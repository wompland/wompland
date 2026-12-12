import type { HtmlDocument, Url } from '@wompland/domain';
import { Parser } from 'htmlparser2';
import { resolveHttpUrl } from './dom.ts';

const FEED_TYPES = new Set(['application/rss+xml', 'application/atom+xml']);

export interface FeedLink {
  feedUrl: Url;
  title: string | undefined;
}

export interface PageFeed {
  link: FeedLink | undefined;
  pageTitle: string;
}

/**
 * Finds a page's first RSS or Atom <link rel="alternate">, and its title. Reads
 * the tags in order without building a DOM, which costs a small fraction of
 * what jsdom does and adds up over a long list of sites.
 */
export function findPageFeed(page: HtmlDocument): PageFeed {
  let base: string | undefined;
  let link: Record<string, string> | undefined;
  let title: string | undefined;
  let inTitle = false;
  let svgDepth = 0; // an <svg> has <title> elements of its own
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'svg') svgDepth += 1;
      else if (name === 'base') base ??= attributes.href;
      else if (name === 'link' && isFeedLink(attributes)) link ??= attributes;
      else if (name === 'title' && title === undefined && svgDepth === 0) {
        title = '';
        inTitle = true;
      }
    },
    ontext(text) {
      if (inTitle) title += text;
    },
    onclosetag(name) {
      if (name === 'svg') svgDepth -= 1;
      else if (name === 'title') inTitle = false;
    },
  });
  parser.end(page.html);
  const baseUrl = (base !== undefined && URL.parse(base, page.url)?.href) || page.url;
  const feedUrl = link && resolveHttpUrl(link.href ?? '', baseUrl);
  return {
    link: feedUrl && { feedUrl, title: link?.title?.trim() || undefined },
    pageTitle: (title ?? '').replace(/\s+/g, ' ').trim(),
  };
}

function isFeedLink({ rel = '', type = '', href }: Record<string, string>): boolean {
  return (
    href !== undefined &&
    rel.toLowerCase().split(/\s+/).includes('alternate') &&
    FEED_TYPES.has(type.trim().toLowerCase())
  );
}
