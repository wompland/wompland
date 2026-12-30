import type { Database } from '@wompland/sqlite';

import type { IsoDate } from '../types.ts';

/**
 * How far someone has read the posts of a list, and the removals of posts. Both are numbers of
 * changes, which only go up, whatever the clock does.
 */
export interface ReadingPoint {
  posts: Position;
  removals: Position;
}

export interface Position {
  /**
   * What brought the last one that was read: its own change, or its feed joining the list when
   * that came later.
   */
  broughtBy: number;
  /** Its own change. A feed that joins brings many, in the order of these. */
  change: number;
}

export interface NextRemovals {
  itemIds: number[];
  /** Where reading these leads to. */
  upTo: Position;
  more: boolean;
}

/** A list and those of its feeds that are read. */
export interface ListFeeds {
  opmlUrl: string;
  feedUrls: string[];
}

/** So a page cannot be long because of what was removed. */
const REMOVALS_PER_PAGE = 5_000;

/**
 * What to read of a list since a position. Reading in the order of `broughtBy` misses nothing:
 * whatever happens to a post or to the list later puts it after every position there is, and a
 * post that moves there is read as it is then.
 *
 * A feed's rows are looked up from the first unread one in an index, so a reader who is up to
 * date costs one look at each feed.
 */
const nextIn = (table: 'items' | 'removed_items', id: 'id' | 'item_id'): string => `
  SELECT max(t.change_id, lf.joined) AS brought_by, t.change_id, t.${id} AS item_id
  FROM list_feeds lf CROSS JOIN ${table} t ON t.feed_url = lf.feed_url
    AND t.change_id > CASE
      WHEN lf.joined > ?1 THEN 0
      WHEN lf.joined = ?1 THEN ?2
      ELSE ?1 END
  WHERE lf.opml_url = ?3 AND lf.feed_url IN (SELECT value FROM json_each(?4))
  ORDER BY brought_by, t.change_id LIMIT ?5`;

const NEXT_POSTS = nextIn('items', 'id');
const NEXT_REMOVALS = nextIn('removed_items', 'item_id');

export class ChangeRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Before every post there is. Nothing that is already removed is news to who starts here. */
  beginning(): ReadingPoint {
    return { posts: { broughtBy: 0, change: 0 }, removals: this.now() };
  }

  /**
   * Whether everything after a point is still known. It is not once a removal after it is
   * forgotten, or when a backup was put back and the point was given out after it was made.
   */
  canGoOnFrom({ posts, removals }: ReadingPoint): boolean {
    const { latest, forgottenTo } = this.numbers();
    const last = Math.max(posts.broughtBy, posts.change, removals.broughtBy, removals.change);
    return removals.broughtBy >= forgottenTo && last <= latest;
  }

  nextPosts(list: ListFeeds, after: Position, max: number): (Position & { itemId: number })[] {
    return this.next(NEXT_POSTS, list, after, max);
  }

  nextRemovals(list: ListFeeds, after: Position): NextRemovals {
    const removals = this.next(NEXT_REMOVALS, list, after, REMOVALS_PER_PAGE);
    const last = removals.length === REMOVALS_PER_PAGE ? removals.at(-1) : undefined;
    return {
      itemIds: removals.map(({ itemId }) => itemId),
      upTo: last ?? this.now(),
      more: last !== undefined,
    };
  }

  forgetRemovalsBefore(cutoff: IsoDate): void {
    this.db.run(
      `UPDATE changes SET removals_forgotten_to = max(removals_forgotten_to,
         (SELECT coalesce(max(change_id), 0) FROM removed_items WHERE removed_at < ?))`,
      cutoff,
    );
    this.db.run(
      'DELETE FROM removed_items WHERE change_id <= (SELECT removals_forgotten_to FROM changes)',
    );
  }

  private next(
    sql: string,
    { opmlUrl, feedUrls }: ListFeeds,
    { broughtBy, change }: Position,
    max: number,
  ): (Position & { itemId: number })[] {
    return this.db
      .all(sql, broughtBy, change, opmlUrl, JSON.stringify(feedUrls), max)
      .map((row) => ({
        broughtBy: row.brought_by as number,
        change: row.change_id as number,
        itemId: row.item_id as number,
      }));
  }

  /** After everything that has happened. */
  private now(): Position {
    const { latest } = this.numbers();
    return { broughtBy: latest, change: latest };
  }

  private numbers(): { latest: number; forgottenTo: number } {
    const row = this.db.get('SELECT latest, removals_forgotten_to FROM changes');
    if (row === undefined) throw new Error('The changes table has lost its row');
    return { latest: row.latest as number, forgottenTo: row.removals_forgotten_to as number };
  }
}
