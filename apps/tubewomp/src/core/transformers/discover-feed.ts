import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';
import { feedTitle } from '../formats/feeds.ts';
import { findPageFeed } from './feed-link.ts';
import { fetchPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { RunContext, Transformer } from './transformer.ts';

export const discoverFeedTransformer: Transformer<Record<string, never>> = {
  label: 'Discover feed',
  description:
    'Fetches a web page, finds its RSS or Atom feed from <link rel="alternate"> in the page head, and returns a subscription titled with the feed\'s own title. If the feed cannot be read, the title falls back to the link\'s title, then the page title. Remembers a feed for 5 to 9 days, and a page without one for 1 to 3. Run all looks again.',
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
    if (subscription === 'none') throw new Error(`No RSS or Atom feed link found at ${site}`);
    return { out: { format: 'subscription', list: false, data: subscription } };
  },
};

/**
 * Remembers only settled answers: a page that could not be fetched is tried
 * again next time, and so is a feed whose own title could not be read.
 */
async function discover(site: Url, context: RunContext): Promise<Subscription | 'none'> {
  // The answer is kept, so the pages behind it need not be.
  const page = await fetchPage(site, context, { cache: 'no-store' });
  const { link, pageTitle } = findPageFeed({ url: page.url, html: page.body });
  if (link === undefined) {
    context.discoveredFeeds?.save(site, 'none');
    return 'none';
  }
  const found = { feedUrl: link.feedUrl, siteUrl: page.url };
  let title: string;
  try {
    title = feedTitle((await fetchPage(link.feedUrl, context, { cache: 'no-store' })).body);
  } catch {
    const fallback = link.title ?? (pageTitle || new URL(page.url).hostname);
    return { title: fallback, ...found };
  }
  const subscription: Subscription = { title, ...found };
  context.discoveredFeeds?.save(site, subscription);
  return subscription;
}
