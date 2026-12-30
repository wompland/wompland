import type { Database, Row } from '@wompland/sqlite';
import type { PostEnclosure, RiverFeedFolder, Url } from '@wompland/domain';
import type { SQLInputValue } from 'node:sqlite';

import type { PersonId } from '../person.ts';
import type {
  FollowedFeed,
  Post,
  PostIdsRequest,
  PostPage,
  PostPageRequest,
  PostScope,
  PostSelection,
  PostState,
} from '../posts.ts';

/** A condition in SQL on `posts`, with its parameters. */
interface Condition {
  sql: string;
  params: SQLInputValue[];
}

/**
 * A person's posts, for the web reader and for apps. The posts of a feed that left the list
 * show only among the starred ones.
 */
export class PostRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  page(person: PersonId, { order, limit, after, ...selection }: PostPageRequest): PostPage {
    const until = this.newestArrival(person);
    const [direction, beyond] = order === 'newest' ? ['DESC', '<'] : ['ASC', '>'];
    const conditions = selected(person, selection);
    if (after !== undefined) {
      conditions.push({
        sql: `(published_at, id) ${beyond} (?, ?)`,
        params: [after.publishedAt.getTime(), after.id],
      });
    }
    const { sql, params } = allOf(conditions);
    const rows = this.db.all(
      `SELECT posts.*, html FROM posts JOIN post_contents ON post_id = posts.id
       WHERE ${sql} ORDER BY published_at ${direction}, id ${direction} LIMIT ?`,
      ...params,
      limit + 1,
    );
    const posts = rows.slice(0, limit).map(toPost);
    const last = posts.at(-1);
    const hasMore = rows.length > limit && last !== undefined;
    return {
      posts,
      next: hasMore ? { publishedAt: last.publishedAt, id: last.id } : undefined,
      until,
    };
  }

  /** The highest id first, which is the last to arrive. */
  ids(person: PersonId, { receivedSince, before, limit, ...selection }: PostIdsRequest): number[] {
    const conditions = selected(person, selection);
    if (receivedSince !== undefined) {
      // Ids and arrivals go up together, so the first id that is new enough bounds the search.
      conditions.push({
        sql: `id >= (SELECT id FROM posts WHERE person = ? AND received_at >= ?
          ORDER BY received_at, id LIMIT 1)`,
        params: [person, receivedSince.getTime()],
      });
    }
    if (before !== undefined) conditions.push({ sql: 'id < ?', params: [before] });
    const { sql, params } = allOf(conditions);
    return this.db
      .all(`SELECT id FROM posts WHERE ${sql} ORDER BY id DESC LIMIT ?`, ...params, limit ?? -1)
      .map(({ id }) => id as number);
  }

  /** Those of `ids` that the person has, in the order asked for. */
  byIds(person: PersonId, ids: number[]): Post[] {
    return this.db
      .all(
        // A cross join, because SQLite would go through all the person's posts first.
        `SELECT posts.*, html FROM json_each(?) AS asked CROSS JOIN posts ON posts.id = asked.value
           JOIN post_contents ON post_id = posts.id
         WHERE person = ? ORDER BY asked.key`,
        JSON.stringify(ids),
        person,
      )
      .map(toPost);
  }

  /** What the person did with those of `ids` that they have. */
  states(person: PersonId, ids: number[]): PostState[] {
    return this.db
      .all(
        `SELECT posts.id, read_at, starred_at
         FROM json_each(?) AS asked CROSS JOIN posts ON posts.id = asked.value WHERE person = ?`,
        JSON.stringify(ids),
        person,
      )
      .map(toPostState);
  }

  /** When the newest post arrived, or 1970 when there is none. */
  newestArrival(person: PersonId): Date {
    const row = this.db.get('SELECT max(received_at) AS last FROM posts WHERE person = ?', person);
    return new Date((row?.last as number | null) ?? 0);
  }

  /** Passes over ids that the person does not have, such as posts that were deleted since. */
  setRead(person: PersonId, ids: number[], isRead: boolean, now: Date): void {
    this.mark(person, ids, { column: 'read_at', at: isRead ? now : undefined });
  }

  /** Passes over ids that the person does not have. */
  setStarred(person: PersonId, ids: number[], isStarred: boolean, now: Date): void {
    this.mark(person, ids, { column: 'starred_at', at: isStarred ? now : undefined });
  }

  /**
   * Marks as read what arrived up to `until`. Later posts stay unread. `now` is what
   * `undoMarkAllRead` takes.
   */
  markAllRead(person: PersonId, scope: PostScope, until: Date, now: Date): void {
    const { sql, params } = allOf([
      ...selected(person, { view: 'unread', scope }),
      { sql: 'received_at <= ?', params: [until.getTime()] },
    ]);
    this.db.run(`UPDATE posts SET read_at = ? WHERE ${sql}`, now.getTime(), ...params);
  }

  /** How many posts `markAllRead` marked at `markedAt` and are still read. */
  countMarkedRead(person: PersonId, markedAt: Date): number {
    const sql = 'SELECT count(*) AS n FROM posts WHERE person = ? AND read_at = ?';
    return Number(this.db.get(sql, person, markedAt.getTime())?.n);
  }

  undoMarkAllRead(person: PersonId, markedAt: Date): void {
    const sql = 'UPDATE posts SET read_at = NULL WHERE person = ? AND read_at = ?';
    this.db.run(sql, person, markedAt.getTime());
  }

  /** The feeds the person follows, by title, with how many posts are unread in each. */
  followedFeeds(person: PersonId): FollowedFeed[] {
    return this.db
      .all(
        `SELECT *, (SELECT count(*) FROM posts WHERE feed_id = feeds.id AND read_at IS NULL) AS unread
         FROM feeds WHERE person = ? AND left_at IS NULL`,
        person,
      )
      .map(toFollowedFeed)
      .sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id);
  }

  /** A feed of the person's, also when it has left the list and only starred posts are there of it. */
  feed(person: PersonId, feedId: number): Pick<FollowedFeed, 'id' | 'url' | 'title'> | undefined {
    const sql = 'SELECT url, title FROM feeds WHERE person = ? AND id = ?';
    const row = this.db.get(sql, person, feedId);
    return row && { id: feedId, url: row.url as Url, title: row.title as string };
  }

  private mark(
    person: PersonId,
    ids: number[],
    { column, at }: { column: 'read_at' | 'starred_at'; at: Date | undefined },
  ): void {
    // A post that is marked already keeps its first moment, from which the cleanup counts.
    this.db.run(
      `UPDATE posts SET ${column} = ? WHERE person = ?
         AND id IN (SELECT value FROM json_each(?)) AND ${column} IS ${at ? '' : 'NOT'} NULL`,
      at?.getTime() ?? null,
      person,
      JSON.stringify(ids),
    );
  }
}

const VIEWS: Record<PostSelection['view'], Condition[]> = {
  unread: [{ sql: 'read_at IS NULL', params: [] }],
  starred: [{ sql: 'starred_at IS NOT NULL', params: [] }],
  all: [],
};

function selected(person: PersonId, { view, scope }: PostSelection): Condition[] {
  const conditions = [{ sql: 'person = ?', params: [person] }, ...VIEWS[view]];
  switch (scope.kind) {
    case 'feed':
      conditions.push({ sql: 'feed_id = ?', params: [scope.feedId] });
      break;
    case 'folder':
      conditions.push({
        sql: `+feed_id IN (SELECT feeds.id FROM feeds, json_each(folders) AS folder
          WHERE person = ? AND left_at IS NULL AND folder.value ->> 'title' = ?)`,
        params: [person, scope.title],
      });
      break;
    case 'everything':
      break;
  }
  if (view !== 'starred') {
    // The plus keeps SQLite on the index of the list's order, which has the feed in it too.
    conditions.push({
      sql: '+feed_id IN (SELECT id FROM feeds WHERE person = ? AND left_at IS NULL)',
      params: [person],
    });
  }
  return conditions;
}

function allOf(conditions: Condition[]): Condition {
  return {
    sql: conditions.map(({ sql }) => sql).join(' AND '),
    params: conditions.flatMap(({ params }) => params),
  };
}

function toPost(row: Row): Post {
  return {
    ...toPostState(row),
    feedId: row.feed_id as number,
    title: row.title as string | null,
    author: row.author as string | null,
    link: row.link as Url | null,
    contentHtml: row.html as string,
    enclosure:
      row.enclosure === null ? null : (JSON.parse(row.enclosure as string) as PostEnclosure),
    publishedAt: new Date(row.published_at as number),
    receivedAt: new Date(row.received_at as number),
  };
}

function toPostState(row: Row): PostState {
  return {
    id: row.id as number,
    isRead: row.read_at !== null,
    isStarred: row.starred_at !== null,
  };
}

function toFollowedFeed(row: Row): FollowedFeed {
  return {
    id: row.id as number,
    url: row.url as Url,
    title: row.title as string,
    siteUrl: row.site_url as Url | null,
    folders: JSON.parse(row.folders as string) as RiverFeedFolder[],
    error: row.error as string | null,
    listFeedId: row.list_feed_id as string | null,
    riverFeedId: row.river_feed_id as number | null,
    unread: row.unread as number,
  };
}
