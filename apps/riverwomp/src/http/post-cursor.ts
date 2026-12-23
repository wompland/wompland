import { createHash } from 'node:crypto';

import type { ReadingPoint } from '../db/store.ts';

const CURSOR = /^([\w-]+)\.(\d{1,15})\.(\d{1,15})\.(\d{1,15})\.(\d{1,15})$/;

/**
 * A reading point as the API gives it out. It says which list it is for too, because a river can
 * get another one, whose older posts would then seem to be read.
 */
export function cursorAt(listKey: string, { posts, removals }: ReadingPoint): string {
  const numbers = [posts.broughtBy, posts.change, removals.broughtBy, removals.change];
  return [listTag(listKey), ...numbers].join('.');
}

/** Undefined when it is no cursor for this list. */
export function pointOf(cursor: string, listKey: string): ReadingPoint | undefined {
  const [, tag, ...numbers] = CURSOR.exec(cursor) ?? [];
  if (tag !== listTag(listKey)) return undefined;
  const [postBroughtBy = 0, post = 0, removalBroughtBy = 0, removal = 0] = numbers.map(Number);
  return {
    posts: { broughtBy: postBroughtBy, change: post },
    removals: { broughtBy: removalBroughtBy, change: removal },
  };
}

const listTag = (listKey: string): string =>
  createHash('sha256').update(listKey).digest('base64url').slice(0, 8);
