import type { Database } from '@wompland/sqlite';
import type { Url } from '@wompland/domain';

import { isFollowed, type JoinedFeed } from '../joined-feeds.ts';
import type { PersonId } from '../person.ts';
import { DAY_MS } from '../time.ts';

/** How long the unread posts of a feed wait for it to come back, after it left the list. */
export const LEFT_FEED_DAYS = 30;

/** A feed as posts are stored under it. */
export interface StoredFeed {
  id: number;
  firstPostAt: Date | undefined;
}

/** The feeds each person follows or followed, each with a number of its own. */
export class FeedRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Makes `joined` the feeds the person has. Whatever is not in it, or not followed, has left. */
  replace(person: PersonId, joined: JoinedFeed[], now: Date): void {
    this.db.transaction(() => {
      const kept = new Set<number>();
      for (const [feed, known] of this.withKnownIds(person, joined)) {
        const id = this.oneOf(person, feed, known);
        this.keep(person, id, feed);
        this.setFollowed(id, isFollowed(feed), now);
        kept.add(id);
      }
      for (const id of this.idsOf(person)) {
        if (!kept.has(id)) this.setFollowed(id, false, now);
      }
    });
  }

  /** The number of the feed that is or was at an address. */
  idAt(person: PersonId, url: Url): number | undefined {
    const sql = 'SELECT feed_id FROM feed_addresses WHERE person = ? AND url = ?';
    return this.db.get(sql, person, url)?.feed_id as number | undefined;
  }

  /** The feeds that a river has, by RiverWomp's id for them. */
  byRiverFeedId(person: PersonId): Map<number, StoredFeed> {
    const rows = this.db.all(
      `SELECT id, river_feed_id, first_post_at FROM feeds
       WHERE person = ? AND river_feed_id IS NOT NULL`,
      person,
    );
    return new Map(
      rows.map((row) => [
        row.river_feed_id as number,
        {
          id: row.id as number,
          firstPostAt:
            row.first_post_at === null ? undefined : new Date(row.first_post_at as number),
        },
      ]),
    );
  }

  /**
   * Forgets which feeds RiverWomp has that are not in `riverFeedIds`. A river does not say so for
   * the posts of a feed that left it, but no longer offers them.
   */
  keepRiverFeeds(person: PersonId, riverFeedIds: number[]): void {
    this.db.transaction(() => {
      const gone = this.db.all(
        `SELECT id FROM feeds WHERE person = ? AND river_feed_id IS NOT NULL
           AND river_feed_id NOT IN (SELECT value FROM json_each(?))`,
        person,
        JSON.stringify(riverFeedIds),
      );
      for (const { id } of gone) {
        this.db.run('UPDATE feeds SET river_feed_id = NULL WHERE id = ?', id!);
        this.db.run('UPDATE posts SET river_post_id = NULL WHERE feed_id = ?', id!);
      }
    });
  }

  private idsOf(person: PersonId): number[] {
    return this.db
      .all('SELECT id FROM feeds WHERE person = ?', person)
      .map(({ id }) => id as number);
  }

  /**
   * Each feed with the numbers its addresses have already. There are several when a feed moved to
   * the address of another one. A number is given to one feed only: when an address changed
   * hands, the feed that RiverWomp has under that number keeps it.
   */
  private withKnownIds(person: PersonId, joined: JoinedFeed[]): [JoinedFeed, number[]][] {
    const riverFeedIds = new Set(joined.map(({ riverFeedId }) => riverFeedId));
    const given = new Set<number>();
    return joined.map((feed) => {
      const known = this.db
        .all(
          `SELECT DISTINCT feeds.id, river_feed_id FROM feed_addresses
             JOIN feeds ON feeds.id = feed_id
           WHERE feed_addresses.person = ? AND feed_addresses.url IN (SELECT value FROM json_each(?))
           ORDER BY feeds.id`,
          person,
          JSON.stringify(feed.addresses),
        )
        .filter(({ id, river_feed_id: riverFeedId }) => {
          const isAnothers =
            riverFeedId !== null &&
            riverFeedId !== feed.riverFeedId &&
            riverFeedIds.has(riverFeedId as number);
          return !isAnothers && !given.has(id as number);
        })
        .map(({ id }) => id as number);
      known.forEach((id) => given.add(id));
      return [feed, known];
    });
  }

  private oneOf(person: PersonId, feed: JoinedFeed, [first, ...others]: number[]): number {
    if (first === undefined) return this.add(person, feed);
    for (const other of others) this.merge(other, first);
    return first;
  }

  private add(person: PersonId, { addresses, title }: JoinedFeed): number {
    const row = this.db.get(
      `INSERT INTO feeds (person, url, title, folders) VALUES (?, ?, ?, '[]') RETURNING id`,
      person,
      addresses[0],
      title,
    );
    return row!.id as number;
  }

  private keep(person: PersonId, id: number, feed: JoinedFeed): void {
    this.db.run(
      // A feed that left keeps the name the person gave it, which its starred posts still show.
      `UPDATE feeds SET url = ?, title = iif(?, ?, title), site_url = ?, folders = ?, error = ?,
         list_feed_id = ?, river_feed_id = coalesce(?, river_feed_id) WHERE id = ?`,
      feed.addresses[0],
      Number(isFollowed(feed)),
      feed.title,
      feed.siteUrl,
      JSON.stringify(feed.folders),
      feed.error,
      feed.listFeedId,
      feed.riverFeedId,
      id,
    );
    for (const url of feed.addresses) {
      this.db.run(
        `INSERT INTO feed_addresses (person, url, feed_id) VALUES (?, ?, ?)
         ON CONFLICT (person, url) DO UPDATE SET feed_id = excluded.feed_id
           WHERE feed_id <> excluded.feed_id`,
        person,
        url,
        id,
      );
    }
  }

  private setFollowed(id: number, isFollowed: boolean, now: Date): void {
    if (!isFollowed) {
      this.db.run(
        'UPDATE feeds SET left_at = ? WHERE id = ? AND left_at IS NULL',
        now.getTime(),
        id,
      );
      return;
    }
    // After so long it is like a new feed. See `startsAsRead` in synced-posts.ts.
    this.db.run(
      `UPDATE feeds SET left_at = NULL, first_post_at = iif(left_at < ?, NULL, first_post_at)
       WHERE id = ? AND left_at IS NOT NULL`,
      now.getTime() - LEFT_FEED_DAYS * DAY_MS,
      id,
    );
  }

  /** Two numbers turned out to be one feed. A post that both have is read or starred if either was. */
  private merge(from: number, into: number): void {
    this.db.run(
      `UPDATE posts SET
         read_at = coalesce(posts.read_at, twin.read_at),
         starred_at = coalesce(posts.starred_at, twin.starred_at),
         river_post_id = coalesce(posts.river_post_id, twin.river_post_id),
         seen_in_pass = max(posts.seen_in_pass, twin.seen_in_pass)
       FROM posts AS twin
       WHERE posts.feed_id = ?1 AND twin.feed_id = ?2 AND twin.guid = posts.guid`,
      into,
      from,
    );
    this.db.run(
      `DELETE FROM posts WHERE feed_id = ?2
         AND guid IN (SELECT guid FROM posts WHERE feed_id = ?1)`,
      into,
      from,
    );
    this.db.run('UPDATE posts SET feed_id = ? WHERE feed_id = ?', into, from);
    this.db.run(
      `INSERT OR IGNORE INTO forgotten_posts (feed_id, guid)
       SELECT ?, guid FROM forgotten_posts WHERE feed_id = ?`,
      into,
      from,
    );
    this.db.run('DELETE FROM forgotten_posts WHERE feed_id = ?', from);
    this.db.run(
      `UPDATE posts SET read_at = received_at WHERE feed_id = ?1 AND read_at IS NULL
         AND guid IN (SELECT guid FROM forgotten_posts WHERE feed_id = ?1)`,
      into,
    );
    this.db.run(
      `UPDATE feeds SET first_post_at =
         (SELECT min(first_post_at) FROM feeds WHERE id IN (?1, ?2)) WHERE id = ?1`,
      into,
      from,
    );
    this.db.run('UPDATE feed_addresses SET feed_id = ? WHERE feed_id = ?', into, from);
    this.db.run('DELETE FROM feeds WHERE id = ?', from);
  }
}
