import type { PostScope } from '../posts.ts';

/** The states of Google Reader that ReaderWomp has. */
export const STATE = {
  readingList: 'user/-/state/com.google/reading-list',
  read: 'user/-/state/com.google/read',
  starred: 'user/-/state/com.google/starred',
} as const;

const LABEL = 'user/-/label/';
const LONG_POST_ID = 'tag:google.com,2005:reader/item/';

/** An app makes this id itself after it renamed a folder, so it has to be the name as it is. */
export const folderId = (title: string) => LABEL + title;

/** The title of a folder, or undefined when `id` is not a folder's. */
export function folderTitleOf(id: string): string | undefined {
  return id.startsWith(LABEL) && id.length > LABEL.length ? id.slice(LABEL.length) : undefined;
}

export const feedId = (id: number) => `feed/${id}`;

export function feedNumberOf(id: string): number | undefined {
  return wholeNumber(/^feed\/(\d+)$/.exec(id)?.[1]);
}

/** Google Reader has two forms of a post's id. This one is in `contents`. */
export const longPostId = (id: number) => LONG_POST_ID + id.toString(16).padStart(16, '0');

/** Reads both forms. Undefined for an id that no post of ReaderWomp can have. */
export function postIdOf(text: string): number | undefined {
  if (!text.startsWith(LONG_POST_ID)) return wholeNumber(text);
  const hex = text.slice(LONG_POST_ID.length);
  return /^[\da-f]{16}$/i.test(hex) ? safe(Number(`0x${hex}`)) : undefined;
}

/** The posts that a stream has, or undefined for a stream that ReaderWomp does not have. */
export function scopeOf(stream: string): PostScope | undefined {
  if (stream === STATE.readingList) return { kind: 'everything' };
  const number = feedNumberOf(stream);
  if (number !== undefined) return { kind: 'feed', feedId: number };
  const title = folderTitleOf(stream);
  return title === undefined ? undefined : { kind: 'folder', title };
}

function wholeNumber(digits: string | undefined): number | undefined {
  return digits !== undefined && /^\d+$/.test(digits) ? safe(Number(digits)) : undefined;
}

const safe = (value: number) => (Number.isSafeInteger(value) ? value : undefined);
