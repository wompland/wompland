import type { HeldFeed, HeldPost } from '../db/held-posts.ts';
import { DAY_MS, HOUR_MS, SECOND_MS } from '../time.ts';
import type { FeedItem } from './feed-items.ts';

/** How long RiverWomp keeps a post after it was published, unless ITEM_TTL_DAYS says otherwise. */
const RIVER_KEEPS_MS = 30 * DAY_MS;

/** RiverWomp takes the newest of a feed that has more. */
const RIVER_READS_ITEMS = 200;

/**
 * RiverWomp reads a feed every 30 minutes, and every 6 hours when the feed says that it announces
 * its posts. Until then a new post can be on its way.
 */
const RIVER_READS_WITHIN_MS = 6 * HOUR_MS;

/** ReaderWomp syncs every few minutes. A post that waits longer because the syncs stopped is missing. */
const SYNCED_WITHIN_MS = HOUR_MS;

/** Why a post can be on one side only while everything works. */
export type NormalReason =
  /** Only in the feed: */
  | 'too-old'
  | 'too-many'
  | 'undated'
  | 'new'
  | 'forgotten'
  /** Only in ReaderWomp: */
  | 'left-feed'
  | 'kept';

/** Why a post is in ReaderWomp and not in the feed, though the feed still has older ones. */
export type ExtraReason = 'twice' | 'withdrawn';

export interface Comparison {
  inBoth: number;
  missing: FeedItem[];
  extra: { post: HeldPost; reason: ExtraReason }[];
  normal: NormalReason[];
}

export interface Moments {
  now: Date;
  /** When ReaderWomp last had everything that RiverWomp offers. */
  syncedAt: Date;
}

/** Compares the posts of one feed with the feed itself. */
export function compareFeed(
  items: FeedItem[],
  { posts, forgotten }: HeldFeed,
  moments: Moments,
): Comparison {
  const postOf = finderIn(posts);
  const inBoth = new Set(items.map(postOf).filter((post) => post !== undefined));
  const newest = new Set(newestFirst(items).slice(0, RIVER_READS_ITEMS));
  const result: Comparison = { inBoth: inBoth.size, missing: [], extra: [], normal: [] };

  for (const item of items.filter((one) => postOf(one) === undefined)) {
    const isForgotten = item.guid !== undefined && forgotten.has(item.guid);
    const reason = isForgotten ? 'forgotten' : whyAbsent(item, newest.has(item), moments);
    if (reason === undefined) result.missing.push(item);
    else result.normal.push(reason);
  }

  const oldestInFeed = Math.min(...[...inBoth].map(({ publishedAt }) => publishedAt.getTime()));
  for (const post of posts.filter((one) => !inBoth.has(one))) {
    if (items.some((item) => isTwin(item, post))) result.extra.push({ post, reason: 'twice' });
    else if (!post.isOffered) result.normal.push('kept');
    else if (post.publishedAt.getTime() <= oldestInFeed) result.normal.push('left-feed');
    else result.extra.push({ post, reason: 'withdrawn' });
  }
  return result;
}

/** RiverWomp makes the guid of an item without an id and a link from its text, which can change. */
const TEXT_GUID = /^[0-9a-f]{64}$/;

function finderIn(posts: HeldPost[]): (item: FeedItem) => HeldPost | undefined {
  const byGuid = new Map(posts.map((post) => [post.guid, post]));
  const nameless = posts.filter(({ guid }) => TEXT_GUID.test(guid));
  return (item) =>
    item.guid === undefined
      ? nameless.find((post) => isSameMoment(item.publishedAt, post.publishedAt))
      : byGuid.get(item.guid);
}

function whyAbsent(
  { publishedAt }: FeedItem,
  isAmongNewest: boolean,
  { now, syncedAt }: Moments,
): NormalReason | undefined {
  // RiverWomp dates it by the day it first saw it, which can be long ago.
  if (publishedAt === undefined) return 'undated';
  if (publishedAt.getTime() < now.getTime() - RIVER_KEEPS_MS) return 'too-old';
  if (!isAmongNewest) return 'too-many';
  const expectedSync = Math.max(syncedAt.getTime(), now.getTime() - SYNCED_WITHIN_MS);
  if (publishedAt.getTime() > expectedSync - RIVER_READS_WITHIN_MS) return 'new';
  return undefined;
}

/** The feed gave the post another id, so RiverWomp took it for another post. */
const isTwin = (item: FeedItem, post: HeldPost): boolean =>
  post.link !== null && item.link === post.link && isSameMoment(item.publishedAt, post.publishedAt);

/** Dates are written and rounded in several ways. */
const isSameMoment = (a: Date | undefined, b: Date): boolean =>
  a !== undefined && Math.abs(a.getTime() - b.getTime()) < SECOND_MS;

const newestFirst = (items: FeedItem[]): FeedItem[] =>
  items.toSorted((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
