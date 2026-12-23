import { toEnclosure } from './enclosure.ts';
import { textToHtml } from './html.ts';
import { withoutNul } from './limits.ts';
import type { RawFeed, RawItem } from './normalize.ts';
import { child, childText, list } from './xml.ts';

/**
 * JSON Feed 1.0 and 1.1. Throws when the JSON isn't a JSON Feed. A `\u0000` escape
 * is taken out of every string, as the raw character is from an XML feed.
 */
export function readJsonFeed(body: string): RawFeed {
  const feed: unknown = JSON.parse(body, (_key, value: unknown) =>
    typeof value === 'string' ? withoutNul(value) : value,
  );
  const version = childText(feed, 'version') ?? '';
  if (!version.startsWith('https://jsonfeed.org/version/')) throw new Error('not a JSON Feed');
  const feedAuthors = authorsOf(feed);
  return {
    title: childText(feed, 'title'),
    link: childText(feed, 'home_page_url'),
    description: childText(feed, 'description'),
    hub: webSubHub(child(feed, 'hubs')),
    self: childText(feed, 'feed_url'),
    items: list(child(feed, 'items')).map((item) => readItem(item, feedAuthors)),
  };
}

function webSubHub(hubs: unknown): string | undefined {
  const hub = list(hubs).find((candidate) => /websub/i.test(childText(candidate, 'type') ?? ''));
  return childText(hub, 'url');
}

function readItem(item: unknown, feedAuthors: string[]): RawItem {
  const authors = authorsOf(item);
  const texts = itemTexts(item);
  const attachment = list(child(item, 'attachments'))[0];
  return {
    id: childText(item, 'id'),
    title: childText(item, 'title'),
    link: childText(item, 'url') ?? childText(item, 'external_url'),
    html: texts.find((text) => text !== undefined),
    texts,
    date: childText(item, 'date_published') ?? childText(item, 'date_modified'),
    authors: authors.length > 0 ? authors : feedAuthors,
    enclosure: toEnclosure(
      childText(attachment, 'url'),
      childText(attachment, 'mime_type'),
      child(attachment, 'size_in_bytes'),
    ),
  };
}

/** `authors` came with version 1.1, in place of `author`. */
function authorsOf(node: unknown): string[] {
  const authors = child(node, 'authors') ?? child(node, 'author');
  return list(authors)
    .map((author) => childText(author, 'name'))
    .filter((name) => name !== undefined);
}

function itemTexts(item: unknown): (string | undefined)[] {
  return [
    childText(item, 'content_html'),
    textToHtml(childText(item, 'content_text')),
    childText(item, 'summary'),
  ];
}
