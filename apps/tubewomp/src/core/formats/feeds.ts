import type { AtomFeed, FeedItem, Rss2Feed } from '@wompland/domain';
import { htmlText } from './html-text.ts';
import { atomFeedSchema, rss2FeedSchema } from './schemas.ts';
import {
  attribute,
  buildXml,
  childElement,
  childElements,
  childText,
  definedOnly,
  parseXml,
} from './xml.ts';
import type { XmlNode } from './xml.ts';

export function serializeRss2(feed: Rss2Feed): string {
  return buildXml({
    rss: {
      '@_version': '2.0',
      channel: {
        title: feed.title,
        link: feed.link,
        description: feed.description,
        item: feed.items.map(toRssItem),
      },
    },
  });
}

function toRssItem(item: FeedItem): XmlNode {
  return definedOnly({
    title: item.title,
    link: item.link,
    guid: item.id,
    description: item.summary,
    pubDate: item.published,
  });
}

export function parseRss2(xml: string): Rss2Feed {
  const channel = childElement(childElement(parseXml(xml), 'rss'), 'channel');
  return rss2FeedSchema.parse({
    title: childText(channel, 'title') ?? '',
    link: childText(channel, 'link'),
    description: childText(channel, 'description') ?? '',
    items: childElements(channel, 'item').map(fromRssItem),
  });
}

function fromRssItem(item: XmlNode): object {
  return definedOnly({
    title: childText(item, 'title'),
    link: childText(item, 'link'),
    id: childText(item, 'guid'),
    summary: childText(item, 'description'),
    published: childText(item, 'pubDate'),
  });
}

export function serializeAtom(feed: AtomFeed): string {
  return buildXml({
    feed: definedOnly({
      '@_xmlns': 'http://www.w3.org/2005/Atom',
      title: feed.title,
      id: feed.id,
      link: feed.link === undefined ? undefined : { '@_href': feed.link },
      updated: feed.updated,
      entry: feed.items.map(toAtomEntry),
    }),
  });
}

function toAtomEntry(item: FeedItem): XmlNode {
  return definedOnly({
    title: item.title,
    link: item.link === undefined ? undefined : { '@_href': item.link },
    id: item.id,
    summary: item.summary,
    published: item.published,
  });
}

export function parseAtom(xml: string): AtomFeed {
  const feed = childElement(parseXml(xml), 'feed');
  return atomFeedSchema.parse(
    definedOnly({
      title: childText(feed, 'title') ?? '',
      id: childText(feed, 'id') ?? '',
      link: alternateLink(feed),
      updated: childText(feed, 'updated') ?? '',
      items: childElements(feed, 'entry').map(fromAtomEntry),
    }),
  );
}

function fromAtomEntry(entry: XmlNode): object {
  return definedOnly({
    title: childText(entry, 'title'),
    link: alternateLink(entry),
    id: childText(entry, 'id'),
    summary: childText(entry, 'summary') ?? childText(entry, 'content'),
    published: childText(entry, 'published') ?? childText(entry, 'updated'),
  });
}

function alternateLink(node: XmlNode): string | undefined {
  const links = childElements(node, 'link');
  const alternate = links.find((link) => (attribute(link, 'rel') ?? 'alternate') === 'alternate');
  return alternate === undefined ? undefined : attribute(alternate, 'href');
}

/** The title of an RSS 2.0 channel or an Atom feed, as plain text. */
export function feedTitle(xml: string): string {
  const document = parseXml(xml);
  const title = isElement(document.rss)
    ? childText(childElement(childElement(document, 'rss'), 'channel'), 'title')
    : atomTitle(childElement(document, 'feed'));
  if (title === undefined || title.trim() === '') throw new Error('The feed has no title');
  return title.trim();
}

/** An Atom title may be HTML, which is then escaped once more than plain text. */
function atomTitle(feed: XmlNode): string | undefined {
  const title = childText(feed, 'title');
  const isHtml = isElement(feed.title) && attribute(feed.title as XmlNode, 'type') === 'html';
  return title !== undefined && isHtml ? htmlText(title) : title;
}

function isElement(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}
