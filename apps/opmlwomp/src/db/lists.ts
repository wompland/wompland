import type { Subscription, Url } from '@wompland/domain';

import { ConflictError, NotFoundError } from '../errors.ts';
import type { ListDraft } from '../list-draft.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import type { Database, Row } from './database.ts';

/** One person's OPML list, published under a slug of their own. */
export interface List extends ListDraft {
  id: string;
  owner: OwnerId;
  createdAt: Date;
  /** When the list or any feed in it last changed. */
  updatedAt: Date;
}

export interface ListSummary extends List {
  feedCount: number;
}

/** A feed in a list. */
export interface ListedFeed extends Subscription {
  id: string;
}

export const MAX_FEEDS = 5_000;

/** The list already holds as many feeds as it may. */
export class ListFullError extends Error {
  constructor() {
    super(`A list holds at most ${MAX_FEEDS.toLocaleString('en-US')} feeds.`);
  }
}

/** People's lists and the feeds in them. Someone else's list is not found, so its id reveals nothing. */
export class ListRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  listFor(owner: OwnerId): ListSummary[] {
    return this.db
      .all(
        `SELECT lists.*, (SELECT count(*) FROM subscriptions WHERE list_id = lists.id) AS feed_count
         FROM lists WHERE owner = ? ORDER BY title COLLATE NOCASE, created_at`,
        owner,
      )
      .map((row) => ({ ...toList(row), feedCount: row.feed_count as number }));
  }

  getOwned(owner: OwnerId, id: string): List {
    const row = this.db.get('SELECT * FROM lists WHERE id = ? AND owner = ?', id, owner);
    if (!row) throw new NotFoundError(`No list with id ${id}`);
    return toList(row);
  }

  findBySlug(owner: OwnerId, slug: string): List | undefined {
    const row = this.db.get('SELECT * FROM lists WHERE owner = ? AND slug = ?', owner, slug);
    return row && toList(row);
  }

  /** Returns the new list's id. */
  create(owner: OwnerId, { title, slug }: ListDraft): string {
    this.assertSlugFree(owner, slug);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db.run(
      'INSERT INTO lists (id, owner, slug, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      owner,
      slug,
      title,
      now,
      now,
    );
    return id;
  }

  update(list: List, { title, slug }: ListDraft): void {
    if (slug !== list.slug) this.assertSlugFree(list.owner, slug);
    this.db.run('UPDATE lists SET title = ?, slug = ? WHERE id = ?', title, slug, list.id);
    this.touch(list);
  }

  delete(list: List): void {
    this.db.run('DELETE FROM lists WHERE id = ?', list.id);
  }

  /** The list's feeds by title, the order they are published in. */
  feedsOf(list: List): ListedFeed[] {
    return this.db
      .all(
        'SELECT * FROM subscriptions WHERE list_id = ? ORDER BY title COLLATE NOCASE, feed_url',
        list.id,
      )
      .map(toFeed);
  }

  getFeed(list: List, id: string): ListedFeed {
    const row = this.db.get(
      'SELECT * FROM subscriptions WHERE id = ? AND list_id = ?',
      id,
      list.id,
    );
    if (!row) throw new NotFoundError(`No feed with id ${id}`);
    return toFeed(row);
  }

  /** Adds the feeds that the list lacks, all or none, and returns how many those were. */
  addFeeds(list: List, feeds: Subscription[]): number {
    return this.db.transaction(() => {
      let added = 0;
      for (const { title, feedUrl, siteUrl } of feeds) {
        added += this.db.run(
          `INSERT INTO subscriptions (id, list_id, feed_url, title, site_url) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (list_id, feed_url) DO NOTHING`,
          crypto.randomUUID(),
          list.id,
          feedUrl,
          title,
          siteUrl ?? null,
        );
      }
      if (this.countFeeds(list) > MAX_FEEDS) throw new ListFullError();
      if (added > 0) this.touch(list);
      return added;
    });
  }

  renameFeed(list: List, feed: ListedFeed, title: string): void {
    this.db.run('UPDATE subscriptions SET title = ? WHERE id = ?', title, feed.id);
    this.touch(list);
  }

  removeFeed(list: List, feed: ListedFeed): void {
    this.db.run('DELETE FROM subscriptions WHERE id = ?', feed.id);
    this.touch(list);
  }

  private countFeeds(list: List): number {
    const row = this.db.get('SELECT count(*) AS n FROM subscriptions WHERE list_id = ?', list.id);
    return Number(row?.n);
  }

  private touch(list: List): void {
    this.db.run('UPDATE lists SET updated_at = ? WHERE id = ?', new Date().toISOString(), list.id);
  }

  private assertSlugFree(owner: OwnerId, slug: string): void {
    if (this.findBySlug(owner, slug)) {
      throw new ConflictError(`You already have a list with the slug "${slug}".`);
    }
  }
}

function toList(row: Row): List {
  return {
    id: row.id as string,
    owner: ownerId(row.owner as string),
    slug: row.slug as string,
    title: row.title as string,
    createdAt: new Date(row.created_at as string),
    updatedAt: new Date(row.updated_at as string),
  };
}

function toFeed(row: Row): ListedFeed {
  const siteUrl = row.site_url as Url | null;
  return {
    id: row.id as string,
    title: row.title as string,
    feedUrl: row.feed_url as Url,
    ...(siteUrl !== null && { siteUrl }),
  };
}
