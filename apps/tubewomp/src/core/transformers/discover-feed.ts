import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';
import { feedTitle } from '../formats/feeds.ts';
import { findPageFeed } from './feed-link.ts';
import { fetchPage } from './http.ts';
import type { FetchedPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { RunContext, Transformer } from './transformer.ts';

/** Where sites that name no feed most often keep one, the most common first. */
const CONVENTIONAL_PATHS = ['/rss.xml', '/feed', '/index.xml', '/feed.xml'];

export const discoverFeedTransformer: Transformer<Record<string, never>> = {
  label: 'Discover feed',
  description:
    "Fetches a web page and finds its RSS or Atom feed from <link rel=\"alternate\"> in the page head. If the page names none, looks on the site's front page, then at /rss.xml, /feed, /index.xml and /feed.xml. Returns a subscription titled with the feed's own title. If the feed cannot be read, the title falls back to the link's title, then the page title. Remembers a feed for 5 to 9 days, and a site without one for 1 to 3. Run all looks again.",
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

/**
 * Remembers only settled answers: a page that could not be fetched is tried
 * again next time, and so is a feed whose own title could not be read.
 */
async function discover(site: Url, context: RunContext): Promise<Subscription | 'none'> {
  const page = await fetchUncached(site, context);
  const linked = linkedFeed(page) ?? (await frontPageFeed(page.url, context));
  if (linked === undefined) {
    const answer = (await conventionalFeed(page.url, context)) ?? 'none';
    context.discoveredFeeds?.save(site, answer);
    return answer;
  }
  const title = await titleOfFeed(linked.feedUrl, context);
  if (title === undefined) return linked;
  const subscription: Subscription = { ...linked, title };
  context.discoveredFeeds?.save(site, subscription);
  return subscription;
}

/** The feed a page names in its head, titled without reading the feed. */
function linkedFeed(page: FetchedPage): Subscription | undefined {
  const { link, pageTitle } = findPageFeed({ url: page.url, html: page.body });
  if (link === undefined) return undefined;
  const title = link.title ?? (pageTitle || new URL(page.url).hostname);
  return { title, feedUrl: link.feedUrl, siteUrl: page.url };
}

async function frontPageFeed(pageUrl: Url, context: RunContext): Promise<Subscription | undefined> {
  const frontUrl = frontPageOf(pageUrl);
  if (frontUrl === pageUrl) return undefined;
  const frontPage = await unlessStopped(fetchUncached(frontUrl, context), context);
  return frontPage && linkedFeed(frontPage);
}

/** Tries one address at a time, to go easy on the site. */
async function conventionalFeed(
  pageUrl: Url,
  context: RunContext,
): Promise<Subscription | undefined> {
  const siteUrl = frontPageOf(pageUrl);
  for (const path of CONVENTIONAL_PATHS) {
    const feedUrl = new URL(path, siteUrl).href as Url;
    const title = await titleOfFeed(feedUrl, context);
    if (title !== undefined) return { title, feedUrl, siteUrl };
  }
  return undefined;
}

/** Gives undefined when there is no readable feed at the address. */
function titleOfFeed(feedUrl: Url, context: RunContext): Promise<string | undefined> {
  const title = fetchUncached(feedUrl, context).then((feed) => feedTitle(feed.body));
  return unlessStopped(title, context);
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
