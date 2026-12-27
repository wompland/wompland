import type { ParsedFeed } from '../types.ts';
import { ATOM_CONTENT_NODES, readAtom } from './atom.ts';
import { readJsonFeed } from './jsonfeed.ts';
import { withoutNul } from './limits.ts';
import { normalizeFeed, type RawFeed } from './normalize.ts';
import { readRdf, readRss, RSS_RAW_NODES } from './rss.ts';
import { parseXml, rootElement } from './xml.ts';

/** Readers by root element local name. */
const XML_READERS: Record<string, (root: unknown) => RawFeed> = {
  rss: readRss,
  RDF: readRdf,
  feed: readAtom,
};

/** Where a feed body came from, as the parser needs it. */
export interface FeedSource {
  contentType: string;
  /** The final URL after redirects; relative links resolve against it. */
  baseUrl: string;
  /** The HTTP Link header, a second source for WebSub hub and self. */
  linkHeader?: string;
}

/**
 * Parses RSS 0.9x/2.0, RSS 1.0 (RDF), Atom 1.0 and JSON Feed 1.x into one shape.
 * Throws when the body is none of these. Item HTML is sanitized. Dates become ISO
 * 8601, and a date that can't be parsed is left out rather than guessed. Source fields
 * come back as the feed wrote them, for `src/render/`. Every field is held to its
 * limit in `limits.ts`, and no text holds U+0000.
 */
export function parseFeed(body: string, source: FeedSource): ParsedFeed {
  const text = withoutNul(body.replace(/^\uFEFF/, '')).trimStart();
  const raw = isJson(text, source.contentType) ? readJsonFeed(text) : readXmlFeed(text);
  return normalizeFeed(raw, source);
}

function isJson(body: string, contentType: string): boolean {
  if (body.startsWith('<')) return false;
  return body.startsWith('{') || /json/i.test(contentType);
}

/**
 * Titles and other plain text come from a reading that leaves numeric references alone,
 * because `html.ts` decodes them. A body that has any is parsed again for its URLs and its
 * items' HTML, where `src=&#34;` has to be a quote before the markup is read.
 */
function readXmlFeed(body: string): RawFeed {
  const feed = readXml(body, false);
  return body.includes('&#') ? withUrlsAndHtmlOf(readXml(body, true), feed) : feed;
}

/** `feed` with the URLs and HTML of `decoded`, the same document read with its references decoded. */
function withUrlsAndHtmlOf(decoded: RawFeed, feed: RawFeed): RawFeed {
  const { link, hub, self, cloud } = decoded;
  const items = feed.items.map((item, index) => ({
    ...item,
    link: decoded.items[index]?.link,
    enclosure: decoded.items[index]?.enclosure,
    html: decoded.items[index]?.html,
    texts: decoded.items[index]?.texts,
    undecoded: { link: item.link, enclosure: item.enclosure },
  }));
  return { ...feed, link, hub, self, cloud, items };
}

function readXml(body: string, numericReferences: boolean): RawFeed {
  const stopNodes = [...ATOM_CONTENT_NODES, ...RSS_RAW_NODES];
  const [name, root] = rootElement(parseXml(body, { stopNodes, numericReferences }));
  const reader = XML_READERS[name.split(':').pop() ?? name];
  if (reader === undefined) throw new Error(`not a feed: root is <${name}>`);
  return reader(root);
}
