import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';

/** An item of a feed: enough to find its post in ReaderWomp, and to say which one it is. */
export interface FeedItem {
  /** As RiverWomp makes it. Undefined for an item without an id and a link. */
  guid: string | undefined;
  link: string | undefined;
  title: string | undefined;
  /** Undefined when the feed gives none that can be read. */
  publishedAt: Date | undefined;
}

export class NotAFeedError extends Error {}

/** RiverWomp stores a longer guid as its hash. */
const MAX_GUID_LENGTH = 1024;

/** The texts of posts are not compared, and most of a feed is text. Left unread, they cost little. */
const TEXTS = [
  ...['*.item.description', '*.item.content:encoded', '*.item.source:markdown'],
  ...['*.entry.content', '*.entry.summary'],
];

/** A feed can define entities that expand without end. */
const OWN_ENTITIES = { enabled: true, appliesTo: 'external', maxTotalExpansions: 1000 } as const;

/** Numeric references stay as they are, because RiverWomp's guids have them so. */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: OWN_ENTITIES,
  stopNodes: TEXTS,
});

/** What each format calls the parts of an item. */
interface Parts {
  id: string | undefined;
  link: string | undefined;
  title: string | undefined;
  date: string | undefined;
}

/**
 * The items of an RSS, RDF, Atom or JSON feed, each guid once. This reads them apart from
 * RiverWomp's own parser on purpose: a post that RiverWomp overlooks has to show up here.
 */
export function feedItems(body: string, baseUrl: string): FeedItem[] {
  const text = body
    .replaceAll('\0', '')
    .replace(/^\uFEFF/, '')
    .trimStart();
  const items = partsOfItems(text).map((parts) => toItem(parts, baseUrl));
  const seen = new Set<string>();
  return items.filter(({ guid }) => {
    if (guid === undefined) return true;
    const isFirst = !seen.has(guid);
    seen.add(guid);
    return isFirst;
  });
}

function partsOfItems(text: string): Parts[] {
  const root = text.startsWith('{') ? { json: parsed(text, JSON.parse) } : parsedXml(text);
  const [name = '', feed] = Object.entries(root).find(([key]) => !key.startsWith('?')) ?? [];
  switch (name.split(':').pop()) {
    case 'rss':
      return all(child(child(feed, 'channel'), 'item')).map(rssParts);
    case 'RDF':
      return all(child(feed, 'item')).map(rssParts);
    case 'feed':
      return all(child(feed, 'entry')).map(atomParts);
    case 'json':
      if (Array.isArray(child(feed, 'items'))) return all(child(feed, 'items')).map(jsonParts);
  }
  throw new NotAFeedError('The address does not give a feed');
}

const parsedXml = (text: string) => parsed(text, (xml) => parser.parse(xml) as object);

function parsed(text: string, parse: (text: string) => unknown): object {
  try {
    return parse(text) as object;
  } catch (cause) {
    throw new NotAFeedError('The feed is broken', { cause });
  }
}

const rssParts = (item: unknown): Parts => ({
  id: textOf(item, 'guid') ?? textOf(item, '@_rdf:about'),
  link: textOf(item, 'link'),
  title: textOf(item, 'title'),
  date: textOf(item, 'pubDate') ?? textOf(item, 'dc:date'),
});

const atomParts = (entry: unknown): Parts => ({
  id: textOf(entry, 'id'),
  link: textOf(all(child(entry, 'link')).find(isAlternate), '@_href'),
  title: textOf(entry, 'title'),
  date: textOf(entry, 'published') ?? textOf(entry, 'updated'),
});

const jsonParts = (item: unknown): Parts => ({
  id: textOf(item, 'id'),
  link: textOf(item, 'url') ?? textOf(item, 'external_url'),
  title: textOf(item, 'title'),
  date: textOf(item, 'date_published') ?? textOf(item, 'date_modified'),
});

const isAlternate = (link: unknown): boolean =>
  (textOf(link, '@_rel') ?? 'alternate').toLowerCase().split(/\s+/).includes('alternate');

function toItem({ id, link, title, date }: Parts, baseUrl: string): FeedItem {
  const address = webAddressOf(link, baseUrl);
  return { guid: guidOf(id ?? address), link: address, title, publishedAt: dateOf(date) };
}

function guidOf(id: string | undefined): string | undefined {
  if (id === undefined || id.length <= MAX_GUID_LENGTH) return id;
  return `sha256:${createHash('sha256').update(id).digest('hex')}`;
}

function webAddressOf(link: string | undefined, baseUrl: string): string | undefined {
  const url = link === undefined ? null : URL.parse(link, baseUrl);
  if (url === null || !/^https?:$/.test(url.protocol)) return undefined;
  return url.href.replaceAll("'", '%27').replaceAll('`', '%60');
}

function dateOf(text: string | undefined): Date | undefined {
  const date = new Date(text ?? NaN);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function child(node: unknown, name: string): unknown {
  const [first] = all(node);
  return typeof first === 'object' && first !== null
    ? (first as Record<string, unknown>)[name]
    : undefined;
}

function all(node: unknown): unknown[] {
  if (node === undefined) return [];
  return Array.isArray(node) ? node : [node];
}

/** The text of a child, whether or not it has attributes. */
function textOf(node: unknown, name: string): string | undefined {
  const [first] = all(child(node, name));
  const text = typeof first === 'object' ? child(first, '#text') : first;
  if (typeof text !== 'string' && typeof text !== 'number') return undefined;
  return String(text).trim() || undefined;
}
