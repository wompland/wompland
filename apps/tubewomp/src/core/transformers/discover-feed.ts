import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';
import { feedTitle } from '../formats/feeds.ts';
import { htmlDom, resolveHttpUrl } from './dom.ts';
import { fetchPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { RunContext, Transformer } from './transformer.ts';

const FEED_TYPES = new Set(['application/rss+xml', 'application/atom+xml']);

interface FeedLink {
  feedUrl: Url;
  title: string | undefined;
}

export const discoverFeedTransformer: Transformer<Record<string, never>> = {
  label: 'Discover feed',
  description:
    'Fetches a web page, finds its RSS or Atom feed from <link rel="alternate"> in the page head, and returns a subscription titled with the feed\'s own title. If the feed cannot be read, the title falls back to the link\'s title, then the page title.',
  configSchema: z.object({}).strict(),
  defaultConfig: {},
  ports: () => ({
    inputs: { in: { format: 'url', list: false } },
    outputs: { out: { format: 'subscription', list: false } },
  }),
  async run(inputs, _config, context) {
    const page = await fetchPage(inputOf(inputs, 'in', { format: 'url', list: false }), context);
    const document = htmlDom({ url: page.url, html: page.body });
    const link = findFeedLink(document);
    const title = await readFeedTitle(link.feedUrl, context).catch(() =>
      fallbackTitle(link, document),
    );
    const subscription: Subscription = { title, feedUrl: link.feedUrl, siteUrl: page.url };
    return { out: { format: 'subscription', list: false, data: subscription } };
  },
};

function findFeedLink(document: Document): FeedLink {
  const link = [...document.querySelectorAll('link[rel~="alternate" i][href]')].find(isFeedLink);
  const feedUrl = link && resolveHttpUrl(link.getAttribute('href') ?? '', document.baseURI);
  if (feedUrl === undefined) {
    throw new Error(`No RSS or Atom feed link found at ${document.URL}`);
  }
  return { feedUrl, title: link?.getAttribute('title')?.trim() || undefined };
}

function isFeedLink(link: Element): boolean {
  return FEED_TYPES.has((link.getAttribute('type') ?? '').trim().toLowerCase());
}

async function readFeedTitle(feedUrl: Url, context: RunContext): Promise<string> {
  return feedTitle((await fetchPage(feedUrl, context)).body);
}

function fallbackTitle(link: FeedLink, document: Document): string {
  return link.title ?? (document.title.trim() || new URL(document.URL).hostname);
}
