import type { Url } from '@wompland/domain';

import { htmlText } from '../html-text.ts';
import { webUrl } from '../web-url.ts';
import { attribute, child, children, childText, parseXml, rootName } from '../xml.ts';

export type FeedFormat = 'RSS' | 'Atom' | 'JSON Feed';

/** What a feed says about itself. */
export interface FeedHead {
  format: FeedFormat;
  title: string | undefined;
  siteUrl: Url | undefined;
}

/** Reads a document that is a feed (RSS, Atom or JSON Feed). Gives undefined for any other. */
export function readFeed(body: string, url: Url): FeedHead | undefined {
  const text = body.replace(/^\uFEFF/, '').trimStart();
  if (text.startsWith('{')) return readJsonFeed(text, url);
  const root = rootName(text);
  if (root === undefined || !XML_FEED_ROOTS.has(root)) return undefined;
  try {
    return readXmlFeed(parseXml(text), root, url);
  } catch {
    return undefined;
  }
}

const XML_FEED_ROOTS = new Set(['rss', 'rdf:RDF', 'feed', 'atom:feed']);

function readXmlFeed(document: unknown, root: string, url: Url): FeedHead {
  const element = child(document, root);
  if (root === 'feed' || root === 'atom:feed') return readAtom(element, root, url);
  const channel = child(element, 'channel');
  return {
    format: 'RSS',
    title: childText(channel, 'title'),
    siteUrl: webUrl(childText(channel, 'link'), url),
  };
}

function readAtom(feed: unknown, root: string, url: Url): FeedHead {
  const prefix = root.slice(0, -'feed'.length);
  const site = children(feed, `${prefix}link`).find(
    (link) => (attribute(link, 'rel') ?? 'alternate') === 'alternate',
  );
  return {
    format: 'Atom',
    title: atomTitle(feed, `${prefix}title`),
    siteUrl: webUrl(attribute(site, 'href'), url),
  };
}

/** An Atom title may be HTML, which is then escaped once more than plain text. */
function atomTitle(feed: unknown, name: string): string | undefined {
  const title = childText(feed, name);
  const isHtml = attribute(child(feed, name), 'type') === 'html';
  return title !== undefined && isHtml ? htmlText(title) : title;
}

function readJsonFeed(text: string, url: Url): FeedHead | undefined {
  let feed: Record<string, unknown>;
  try {
    feed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const { version, title, home_page_url: site } = feed;
  if (typeof version !== 'string' || !version.includes('jsonfeed.org/version/')) return undefined;
  return {
    format: 'JSON Feed',
    title: (typeof title === 'string' && title.trim()) || undefined,
    siteUrl: typeof site === 'string' ? webUrl(site, url) : undefined,
  };
}
