import type { Url } from '@wompland/domain';
import { Parser } from 'htmlparser2';

import { webUrl } from '../web-url.ts';

/** `application/json` is how the first version of JSON Feed was linked. */
const FEED_TYPES = new Set([
  'application/rss+xml',
  'application/atom+xml',
  'application/feed+json',
  'application/json',
]);

/** The feeds a web page names in `<link rel="alternate">`, in its order, once each. */
export function findFeedLinks(html: string, pageUrl: Url): Url[] {
  let base: string | undefined;
  const hrefs: string[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'base') base ??= attributes.href;
      else if (name === 'link' && isFeedLink(attributes)) hrefs.push(attributes.href ?? '');
    },
  });
  parser.end(html);
  const baseUrl = webUrl(base, pageUrl) ?? pageUrl;
  const urls = hrefs.map((href) => webUrl(href, baseUrl)).filter((url) => url !== undefined);
  return [...new Set(urls)];
}

function isFeedLink({ rel = '', type = '', href = '' }: Record<string, string>): boolean {
  const mediaType = type.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    href.trim() !== '' &&
    rel.toLowerCase().split(/\s+/).includes('alternate') &&
    FEED_TYPES.has(mediaType)
  );
}
