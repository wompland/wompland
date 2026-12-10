import type { Subscription, Url } from '@wompland/domain';
import { z } from 'zod';
import { htmlDom, resolveHttpUrl } from './dom.ts';
import { fetchPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const FEED_TYPES = new Set(['application/rss+xml', 'application/atom+xml']);

export const discoverFeedTransformer: Transformer<Record<string, never>> = {
  label: 'Discover feed',
  description:
    'Fetches a web page and finds its RSS or Atom feed from <link rel="alternate"> in the page head, as a subscription titled after the page.',
  configSchema: z.object({}).strict(),
  defaultConfig: {},
  ports: () => ({
    inputs: { in: { format: 'url', list: false } },
    outputs: { out: { format: 'subscription', list: false } },
  }),
  async run(inputs, _config, context) {
    const page = await fetchPage(inputOf(inputs, 'in', { format: 'url', list: false }), context);
    const subscription = discoverFeed(htmlDom({ url: page.url, html: page.body }));
    return { out: { format: 'subscription', list: false, data: subscription } };
  },
};

export function discoverFeed(document: Document): Subscription {
  const link = [...document.querySelectorAll('link[rel~="alternate" i][href]')].find(isFeedLink);
  const feedUrl = link && resolveHttpUrl(link.getAttribute('href') ?? '', document.baseURI);
  if (feedUrl === undefined) {
    throw new Error(`No RSS or Atom feed link found at ${document.URL}`);
  }
  const siteUrl = document.URL as Url;
  return { title: pageTitle(document, link), feedUrl, siteUrl };
}

function isFeedLink(link: Element): boolean {
  return FEED_TYPES.has((link.getAttribute('type') ?? '').trim().toLowerCase());
}

function pageTitle(document: Document, link: Element | undefined): string {
  const title = document.title.trim() || link?.getAttribute('title')?.trim();
  return title || new URL(document.URL).hostname;
}
