import type { Database } from '@wompland/sqlite';

import type { PersonId } from '../person.ts';
import type { OfferedPost } from '../rivers.ts';
import { DAY_MS } from '../time.ts';
import { LEFT_FEED_DAYS, type StoredFeed } from './feeds.ts';

/** A read post is kept at least this long after it came, and after it was read. */
export const KEEP_READ_DAYS = 30;

/**
 * Which posts of a feed that is new to a person start as unread: those of the last days. Someone
 * who comes from another reader has seen most of what is there. All of it as unread would be
 * thousands of posts, and none would look as if ReaderWomp does not work. The older ones are
 * under “All”.
 */
export const UNREAD_BACKLOG_DAYS = 3;

/** How long after a feed's first post its older ones still come in. RiverWomp can be slow or away. */
const BACKLOG_ARRIVES_WITHIN_MS = DAY_MS;

/** Keeps the copies of RiverWomp's posts. What a person did with a post is never changed here. */
export class SyncedPostRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Storing the same posts again changes nothing. Every post is of one of `feeds`. */
  store(
    person: PersonId,
    posts: OfferedPost[],
    { feeds, pass, now }: { feeds: Map<number, StoredFeed>; pass: number; now: Date },
  ): void {
    const receivedAt = this.nextArrival(person, now);
    for (const post of posts) {
      const feed = feeds.get(post.feedId);
      if (feed === undefined) throw new Error(`No feed ${post.feedId} to store a post under`);
      if (this.update(feed.id, post, pass) || this.wasForgotten(feed.id, post.guid)) continue;
      if (feed.firstPostAt === undefined) this.noteFirstPost(feed, receivedAt);
      this.add(person, feed, post, { pass, receivedAt });
    }
  }

  /** RiverWomp no longer has these. The person's copies stay. */
  stopOffering(person: PersonId, riverPostIds: number[]): void {
    this.db.run(
      `UPDATE posts SET river_post_id = NULL
       WHERE person = ? AND river_post_id IN (SELECT value FROM json_each(?))`,
      person,
      JSON.stringify(riverPostIds),
    );
  }

  /** After reading everything from the beginning, what was not delivered is no longer offered. */
  stopOfferingUnseen(person: PersonId, pass: number): void {
    this.db.run(
      `UPDATE posts SET river_post_id = NULL
       WHERE person = ? AND river_post_id IS NOT NULL AND seen_in_pass < ?`,
      person,
      pass,
    );
  }

  /**
   * Deletes posts that are read, not starred, came and were read long ago, and are no longer
   * offered. Their guids are kept, so that they do not come back as new. Unread posts go only
   * when their feed left the list long ago, and those can come back.
   */
  cleanUp(person: PersonId, now: Date): void {
    const cutoff = now.getTime() - KEEP_READ_DAYS * DAY_MS;
    const done = `person = ?1 AND read_at < ?2 AND received_at < ?2 AND starred_at IS NULL
      AND river_post_id IS NULL`;
    this.db.transaction(() => {
      this.db.run(
        `INSERT OR IGNORE INTO forgotten_posts (feed_id, guid)
         SELECT feed_id, guid FROM posts WHERE ${done}`,
        person,
        cutoff,
      );
      this.db.run(`DELETE FROM posts WHERE ${done}`, person, cutoff);
      const left = now.getTime() - LEFT_FEED_DAYS * DAY_MS;
      this.db.run(
        `DELETE FROM posts WHERE read_at IS NULL AND starred_at IS NULL AND received_at < ?2
           AND feed_id IN (SELECT id FROM feeds WHERE person = ?1 AND left_at < ?2)`,
        person,
        left,
      );
    });
  }

  /**
   * Later than every arrival before it, also when the clock was set back or has not moved. So
   * “everything up to the newest arrival” never takes in a post that comes after it.
   */
  private nextArrival(person: PersonId, now: Date): number {
    const row = this.db.get('SELECT max(received_at) AS last FROM posts WHERE person = ?', person);
    return Math.max(now.getTime(), ((row?.last as number | null) ?? 0) + 1);
  }

  /** Whether the post was there to update. */
  private update(feedId: number, post: OfferedPost, pass: number): boolean {
    const row = this.db.get(
      `UPDATE posts SET river_post_id = ?, seen_in_pass = ?, title = ?, author = ?, link = ?,
         enclosure = ?, published_at = ? WHERE feed_id = ? AND guid = ? RETURNING id`,
      post.id,
      pass,
      post.title,
      post.author,
      post.link,
      enclosureJson(post),
      publicationOf(post),
      feedId,
      post.guid,
    );
    if (row === undefined) return false;
    this.db.run(
      'UPDATE post_contents SET html = ?1 WHERE post_id = ?2 AND html <> ?1',
      post.contentHtml,
      row.id!,
    );
    return true;
  }

  private wasForgotten(feedId: number, guid: string): boolean {
    const sql = 'SELECT 1 FROM forgotten_posts WHERE feed_id = ? AND guid = ?';
    return this.db.get(sql, feedId, guid) !== undefined;
  }

  private noteFirstPost(feed: StoredFeed, receivedAt: number): void {
    feed.firstPostAt = new Date(receivedAt);
    this.db.run('UPDATE feeds SET first_post_at = ? WHERE id = ?', receivedAt, feed.id);
  }

  private add(
    person: PersonId,
    feed: StoredFeed,
    post: OfferedPost,
    { pass, receivedAt }: { pass: number; receivedAt: number },
  ): void {
    const row = this.db.get(
      `INSERT INTO posts (person, feed_id, guid, river_post_id, seen_in_pass, title, author, link,
         enclosure, published_at, received_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      person,
      feed.id,
      post.guid,
      post.id,
      pass,
      post.title,
      post.author,
      post.link,
      enclosureJson(post),
      publicationOf(post),
      receivedAt,
      startsAsRead(feed, post, receivedAt) ? receivedAt : null,
    );
    this.db.run(
      'INSERT INTO post_contents (post_id, html) VALUES (?, ?)',
      row!.id!,
      post.contentHtml,
    );
  }
}

function startsAsRead({ firstPostAt }: StoredFeed, post: OfferedPost, receivedAt: number): boolean {
  const isBacklog =
    firstPostAt !== undefined && receivedAt - firstPostAt.getTime() < BACKLOG_ARRIVES_WITHIN_MS;
  return isBacklog && publicationOf(post) < receivedAt - UNREAD_BACKLOG_DAYS * DAY_MS;
}

/** A feed can date a post in the future. It would stay on top of the list until then. */
function publicationOf({ publishedAt, receivedAt }: OfferedPost): number {
  return Math.min(publishedAt.getTime(), receivedAt.getTime());
}

const enclosureJson = ({ enclosure }: OfferedPost) =>
  enclosure === null ? null : JSON.stringify(enclosure);
