import type { CloudEndpoint } from '../types.ts';
import { mediaImage, rssEnclosure } from './enclosure.ts';
import { decodeXml } from './html.ts';
import { pushLinks } from './links.ts';
import type { RawFeed, RawItem } from './normalize.ts';
import { readOutline } from './outline.ts';
import { attr, child, childText, list, text, texts } from './xml.ts';

const CLOUD_PROTOCOLS: readonly string[] = ['http-post', 'xml-rpc', 'soap'];
/**
 * Kept as raw text by the XML parser, which decodes named entities but not numeric
 * ones such as the `&#10;` between markdown paragraphs.
 */
export const RSS_RAW_NODES = ['*.item.source:markdown'];

/** RSS 0.9x/2.0: `<rss><channel>` with `<item>` children. */
export function readRss(rss: unknown): RawFeed {
  const channel = requireChannel(rss);
  return { ...readChannel(channel), items: list(child(channel, 'item')).map(readItem) };
}

/** RSS 1.0 (RDF): `<rdf:RDF>` with `<channel>` and `<item>` as siblings. */
export function readRdf(rdf: unknown): RawFeed {
  const channel = requireChannel(rdf);
  return { ...readChannel(channel), items: list(child(rdf, 'item')).map(readItem) };
}

function requireChannel(root: unknown): unknown {
  const channel = child(root, 'channel');
  if (typeof channel !== 'object') throw new Error('not a feed: no <channel>');
  return channel;
}

function readChannel(channel: unknown): Omit<RawFeed, 'items'> {
  return {
    title: childText(channel, 'title'),
    link: childText(channel, 'link'),
    description: childText(channel, 'description'),
    date: firstText(channel, ['pubDate', 'lastBuildDate', 'dc:date']),
    cloud: readCloud(child(channel, 'cloud')),
    ...pushLinks(namespacedLinks(channel)),
  };
}

/** `<atom:link>` under any prefix (FeedBurner uses `atom10:`). */
function namespacedLinks(channel: unknown): unknown[] {
  const element = typeof channel === 'object' && channel !== null ? channel : {};
  return Object.entries(element)
    .filter(([name]) => /^[\w.-]+:link$/.test(name))
    .flatMap(([, links]) => list(links));
}

function readItem(item: unknown): RawItem {
  return {
    id: childText(item, 'guid') ?? attr(item, 'rdf:about'),
    title: childText(item, 'title'),
    link: childText(item, 'link') ?? permalinkGuid(item),
    html: firstText(item, ['description', 'content:encoded']),
    texts: [childText(item, 'content:encoded'), childText(item, 'description')],
    date: firstText(item, ['pubDate', 'dc:date']),
    authors: itemAuthors(item),
    enclosure: rssEnclosure(item) ?? mediaImage(item),
    markdown: rawText(child(item, 'source:markdown')),
    outline: readOutline(child(item, 'source:outline')),
  };
}

/** `<dc:creator>` is a name. `<author>` is an email address, with or without one. */
function itemAuthors(item: unknown): string[] {
  const creators = texts(child(item, 'dc:creator'));
  return creators.length > 0 ? creators : texts(child(item, 'author'));
}

function rawText(node: unknown): string | undefined {
  const raw = text(node);
  return raw === undefined ? undefined : decodeXml(raw).toWellFormed();
}

function firstText(node: unknown, names: string[]): string | undefined {
  return names.map((name) => childText(node, name)).find((value) => value !== undefined);
}

/** RSS 2.0: a `<guid>` is a permalink unless `isPermaLink="false"`. */
function permalinkGuid(item: unknown): string | undefined {
  const guid = childText(item, 'guid');
  if (attr(child(item, 'guid'), 'isPermaLink') === 'false') return undefined;
  return guid !== undefined && /^https?:\/\//i.test(guid) ? guid : undefined;
}

function readCloud(cloud: unknown): CloudEndpoint | undefined {
  const domain = attr(cloud, 'domain');
  const protocol = attr(cloud, 'protocol')?.toLowerCase();
  if (domain === undefined || !isCloudProtocol(protocol)) return undefined;
  const path = attr(cloud, 'path') ?? '/';
  const url = cloudUrl(
    domain,
    attr(cloud, 'port') ?? '80',
    path.startsWith('/') ? path : `/${path}`,
  );
  return { url, protocol };
}

function isCloudProtocol(protocol: string | undefined): protocol is CloudEndpoint['protocol'] {
  return protocol !== undefined && CLOUD_PROTOCOLS.includes(protocol);
}

function cloudUrl(domain: string, port: string, path: string): string {
  if (port === '443') return `https://${domain}${path}`;
  const host = port === '80' ? domain : `${domain}:${port}`;
  return `http://${host}${path}`;
}
