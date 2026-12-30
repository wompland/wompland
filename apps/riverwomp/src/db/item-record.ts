import type { Row } from '@wompland/sqlite';
import { createHash } from 'node:crypto';
import type { PostEnclosure, SyncedPost, Url } from '@wompland/domain';

import { htmlSafeText, unescapeHtml } from '../parse/html.ts';
import { MAX_TITLE_LENGTH } from '../parse/limits.ts';
import { httpUrl } from '../parse/links.ts';
import { storedOutline } from '../parse/outline.ts';
import { sanitizeHtml } from '../parse/sanitize.ts';
import type { BodySource } from '../render/item-body.ts';
import type { Enclosure, ItemRecord, ParsedItem } from '../types.ts';
import { nullableString } from './database.ts';

export function contentHash(item: ParsedItem): string {
  const { title, description, markdowntext, outline } = item;
  const { link, enclosure } = item.undecoded ?? item;
  // Only an item that has them hashes them, so other items stored before these
  // fields existed keep their hash and do not all read as changed.
  const source = markdowntext === undefined && outline === undefined ? [] : [markdowntext, outline];
  return createHash('sha256')
    .update(JSON.stringify([title, link, description, enclosure, ...source]))
    .digest('base64url');
}

export const enclosureJson = (item: ParsedItem): string | null =>
  item.enclosure ? JSON.stringify(item.enclosure) : null;

export const outlineJson = (item: ParsedItem): string | null =>
  item.outline ? JSON.stringify(item.outline) : null;

export function toItemRecord(r: Row): ItemRecord {
  const item: ItemRecord = {
    id: r.id as number,
    feedUrl: r.feed_url as string,
    guid: r.guid as string,
    description: (r.description as string | null) ?? '',
    pubDate: r.pub_date as string,
    whenReceived: r.when_received as string,
    whenUpdated: r.when_updated as string,
    likes: [],
    ctLikes: 0,
    metadata: {},
  };
  if (r.title !== null) item.title = r.title as string;
  if (r.link !== null) item.link = r.link as string;
  if (r.enclosure_json !== null)
    item.enclosure = JSON.parse(r.enclosure_json as string) as Enclosure;
  return item;
}

/** Titles are stored as text that is safe in HTML, and sent as plain text. */
export function toSyncedPost(r: Row): SyncedPost {
  const title = nullableString(r.title);
  const enclosure = nullableString(r.enclosure_json);
  return {
    id: r.id as number,
    feedId: r.feed_id as number,
    guid: r.guid as string,
    title: title === null ? null : unescapeHtml(title),
    author: nullableString(r.author),
    link: nullableString(r.link) as Url | null,
    contentHtml: nullableString(r.content) ?? nullableString(r.description) ?? '',
    enclosure: enclosure === null ? null : toPostEnclosure(JSON.parse(enclosure) as Enclosure),
    publishedAt: r.pub_date as string,
    receivedAt: r.when_received as string,
    updatedAt: r.when_updated as string,
  };
}

const toPostEnclosure = ({ url, type, length }: Enclosure): PostEnclosure => ({
  url: url as Url,
  type: type ?? null,
  length: length ?? null,
});

const text = (value: Row[string] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * What a stored row's body is built from. The row is read as the parser reads a feed:
 * its title made safe text, its link an http(s) URL, its description sanitized and its
 * outline checked. A row the parser stored comes back as it was stored, and no other
 * row can put markup of its own in a body.
 */
export function toBodySource(r: Row): BodySource {
  const description = text(r.description);
  const outline = text(r.outline_json);
  return {
    guid: text(r.guid) ?? '',
    title: htmlSafeText(text(r.title), MAX_TITLE_LENGTH),
    link: httpUrl(text(r.link), undefined),
    description: description === undefined ? undefined : sanitizeHtml(description),
    markdowntext: text(r.markdowntext),
    outline: outline === undefined ? undefined : storedOutline(outline),
  };
}
