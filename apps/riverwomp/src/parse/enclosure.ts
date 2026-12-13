import type { Enclosure } from '../types.ts';
import { attr, child, list } from './xml.ts';

/** Media RSS images often carry no MIME type; this still reads as an image to clients. */
const UNKNOWN_IMAGE = 'image/*';

/** An enclosure as written in the feed, before its URL is resolved. */
export function toEnclosure(
  url: string | undefined,
  type?: string,
  length?: unknown,
): Enclosure | undefined {
  if (url === undefined) return undefined;
  const enclosure: Enclosure = { url };
  const bytes = Number(length);
  if (type !== undefined) enclosure.type = type;
  if (Number.isSafeInteger(bytes) && bytes > 0) enclosure.length = bytes;
  return enclosure;
}

export function rssEnclosure(item: unknown): Enclosure | undefined {
  const node = child(item, 'enclosure');
  return toEnclosure(attr(node, 'url'), attr(node, 'type'), attr(node, 'length'));
}

export function atomEnclosure(links: unknown[]): Enclosure | undefined {
  const link = links.find((candidate) => attr(candidate, 'rel') === 'enclosure');
  return toEnclosure(attr(link, 'href'), attr(link, 'type'), attr(link, 'length'));
}

function isImageContent(node: unknown): boolean {
  return attr(node, 'medium') === 'image' || (attr(node, 'type') ?? '').startsWith('image/');
}

function mediaImageIn(parent: unknown): Enclosure | undefined {
  const content = list(child(parent, 'media:content')).find(isImageContent);
  if (content !== undefined)
    return toEnclosure(attr(content, 'url'), attr(content, 'type') ?? UNKNOWN_IMAGE);
  const thumbnail = list(child(parent, 'media:thumbnail'))[0];
  return toEnclosure(attr(thumbnail, 'url'), UNKNOWN_IMAGE);
}

/** A Media RSS image (`media:content` or `media:thumbnail`), also inside `media:group`. */
export function mediaImage(item: unknown): Enclosure | undefined {
  return mediaImageIn(item) ?? mediaImageIn(child(item, 'media:group'));
}
