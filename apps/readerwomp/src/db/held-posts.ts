import type { Database } from '@wompland/sqlite';
import type { Url } from '@wompland/domain';

/** A post as it is compared with its original feed. */
export interface HeldPost {
  guid: string;
  title: string | null;
  link: Url | null;
  publishedAt: Date;
  /** Whether RiverWomp has it too. */
  isOffered: boolean;
}

/** Everything that ReaderWomp knows of one feed's posts. */
export interface HeldFeed {
  posts: HeldPost[];
  /** The guids of posts that were read, and deleted long after. */
  forgotten: Set<string>;
}

/** The posts of one person's feed. A feed's number belongs to one person. */
export function heldFeed(db: Database, feedId: number): HeldFeed {
  const posts = db.all(
    'SELECT guid, title, link, published_at, river_post_id FROM posts WHERE feed_id = ?',
    feedId,
  );
  const forgotten = db.all('SELECT guid FROM forgotten_posts WHERE feed_id = ?', feedId);
  return {
    posts: posts.map((row) => ({
      guid: row.guid as string,
      title: row.title as string | null,
      link: row.link as Url | null,
      publishedAt: new Date(row.published_at as number),
      isOffered: row.river_post_id !== null,
    })),
    forgotten: new Set(forgotten.map(({ guid }) => guid as string)),
  };
}
