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

function readXmlFeed(body: string): RawFeed {
  const [name, root] = rootElement(parseXml(body, [...ATOM_CONTENT_NODES, ...RSS_RAW_NODES]));
  const reader = XML_READERS[name.split(':').pop() ?? name];
  if (reader === undefined) throw new Error(`not a feed: root is <${name}>`);
  return reader(root);
}
