import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';
import { feedTitle } from '../formats/feeds.ts';
import { findPageFeed } from './feed-link.ts';
import { fetchPage, GoneError, permanentAddress } from './http.ts';
import type { FetchedPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { RunContext, Transformer } from './transformer.ts';

/** Where sites that name no feed most often keep one, the most common first. */
const CONVENTIONAL_PATHS = ['/rss.xml', '/feed', '/index.xml', '/feed.xml'];

export const discoverFeedTransformer: Transformer<Record<string, never>> = {
  label: 'Discover feed',
  description:
    "Fetches a web page and finds its RSS or Atom feed from <link rel=\"alternate\"> in the page head. If the page names none, looks on the site's front page, then at /rss.xml, /feed, /index.xml and /feed.xml. Returns a subscription titled with the feed's own title. A feed that moved for good gets its new address, and one that is gone is passed over. If the feed cannot be read, the title falls back to the link's title, then the page title. Remembers a feed for 5 to 9 days, and a site without one for 1 to 3. Run all looks again.",
  configSchema: z.object({}).strict(),
  defaultConfig: {},
  ports: () => ({
    inputs: { in: { format: 'url', list: false } },
    outputs: { out: { format: 'subscription', list: false } },
  }),
  async run(inputs, _config, context) {
    const site = inputOf(inputs, 'in', { format: 'url', list: false });
    const known = context.discoveredFeeds?.find(site);
    const subscription = known === undefined ? await discover(site, context) : known;
    if (subscription === 'none') throw new Error(`No RSS or Atom feed found for ${site}`);
    return { out: { format: 'subscription', list: false, data: subscription } };
  },
};

interface FoundFeed {
  subscription: Subscription;
  /** Whether the feed was read. One that was not has a stand-in for its title. */
  isRead: boolean;
}

/**
 * Remembers only settled answers: a page that could not be fetched is tried
 * again next time, and so is a feed whose own title could not be read.
 */
async function discover(site: Url, context: RunContext): Promise<Subscription | 'none'> {
  const page = await fetchUncached(site, context);
  const found =
    (await linkedFeed(page, context)) ??
    (await frontPageFeed(page.url, context)) ??
    (await conventionalFeed(page.url, context));
  const answer = found?.subscription ?? 'none';
  if (found === undefined || found.isRead) context.discoveredFeeds?.save(site, answer);
  return answer;
}

/** The feed a page names in its head, unless that is gone, or cannot be read and is known to be broken. */
async function linkedFeed(page: FetchedPage, context: RunContext): Promise<FoundFeed | undefined> {
  const { link, pageTitle } = findPageFeed({ url: page.url, html: page.body });
  if (link === undefined) return undefined;
  const siteUrl = page.url;
  const feed = await readFeed(link.feedUrl, context);
  if (feed === 'gone') return undefined;
  if (feed !== 'unreadable') return { subscription: { ...feed, siteUrl }, isRead: true };
  if (context.discoveredFeeds?.isReportedBroken(link.feedUrl)) return undefined;
  const title = link.title ?? (pageTitle || new URL(siteUrl).hostname);
  return { subscription: { title, feedUrl: link.feedUrl, siteUrl }, isRead: false };
}

async function frontPageFeed(pageUrl: Url, context: RunContext): Promise<FoundFeed | undefined> {
  const frontUrl = frontPageOf(pageUrl);
  if (frontUrl === pageUrl) return undefined;
  const frontPage = await unlessStopped(fetchUncached(frontUrl, context), context);
  return frontPage && linkedFeed(frontPage, context);
}

/** Tries one address at a time, to go easy on the site. */
async function conventionalFeed(pageUrl: Url, context: RunContext): Promise<FoundFeed | undefined> {
  const siteUrl = frontPageOf(pageUrl);
  for (const path of CONVENTIONAL_PATHS) {
    const feed = await readFeed(new URL(path, siteUrl).href as Url, context);
    if (typeof feed === 'object') return { subscription: { ...feed, siteUrl }, isRead: true };
  }
  return undefined;
}

/** The feed's own title, and its address, which is the new one when the feed moved for good. */
async function readFeed(
  url: Url,
  context: RunContext,
): Promise<Pick<Subscription, 'title' | 'feedUrl'> | 'gone' | 'unreadable'> {
  try {
    const feed = await fetchUncached(url, context);
    const title = feedTitle(feed.body);
    const movedTo = await unlessStopped(permanentAddress(url, feed.url, context), context);
    return { title, feedUrl: movedTo ?? url };
  } catch (error) {
    context.signal.throwIfAborted();
    return error instanceof GoneError ? 'gone' : 'unreadable';
  }
}

/** Gives undefined for a lookup that failed, but throws when the run was stopped, which settles nothing. */
async function unlessStopped<T>(lookup: Promise<T>, context: RunContext): Promise<T | undefined> {
  try {
    return await lookup;
  } catch {
    context.signal.throwIfAborted();
    return undefined;
  }
}

function frontPageOf(url: Url): Url {
  return new URL('/', url).href as Url;
}

/** The answer is kept, so the pages behind it need not be. */
function fetchUncached(url: Url, context: RunContext): Promise<FetchedPage> {
  return fetchPage(url, context, { cache: 'no-store' });
}
