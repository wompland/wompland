import type { RiverPostPage, SyncedPost } from '@wompland/domain';

import type { ListCopy, Store } from '../db/store.ts';
import { cursorAt, pointOf } from './post-cursor.ts';

/** Bytes of posts in one page, as JSON. A single post can take more, and then it is alone. */
const PAGE_BYTES = 4 * 1024 * 1024;

export interface PageRequest {
  after?: string | undefined;
  limit: number;
}

/** What was added, changed or removed in a list since a cursor, or all it has without one. */
export function riverPosts(
  { feeds, items, changes }: Store,
  { key }: ListCopy,
  { after, limit }: PageRequest,
): RiverPostPage | 'cursor-too-old' {
  const start = after === undefined ? changes.beginning() : pointOf(after, key);
  if (start === undefined || !changes.canGoOnFrom(start)) return 'cursor-too-old';
  const list = { opmlUrl: key, feedUrls: feeds.syncedFor(key).map(({ feedUrl }) => feedUrl) };
  const next = changes.nextPosts(list, start.posts, limit + 1);
  const posts = firstThatFit(
    next.slice(0, limit).map(({ itemId }) => itemId),
    items,
  );
  const removals = changes.nextRemovals(list, start.removals);
  const reached = { posts: next[posts.length - 1] ?? start.posts, removals: removals.upTo };
  return {
    posts,
    removed: removals.itemIds,
    cursor: cursorAt(key, reached),
    more: posts.length < next.length || removals.more,
  };
}

/** Reads one post at a time, so that the ones there is no room for stay on disk. */
function firstThatFit(itemIds: number[], items: Store['items']): SyncedPost[] {
  const posts: SyncedPost[] = [];
  let room = PAGE_BYTES;
  for (const id of itemIds) {
    const post = items.synced(id);
    room -= Buffer.byteLength(JSON.stringify(post));
    if (room < 0 && posts.length > 0) break;
    posts.push(post);
  }
  return posts;
}
