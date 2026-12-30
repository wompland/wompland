import type { Database } from '@wompland/sqlite';

/** Tables whose rows belong to one feed, by `feed_url`. */
const FEED_CHILDREN = ['list_feeds', 'items', 'swept_items', 'feed_aliases'] as const;

/**
 * The URLs a feed was known by before it moved. Every feed URL from outside River,
 * from a list, a push or a client, goes through `canonical` before it is looked up.
 */
export class FeedAliasRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** The URL River keeps the feed under: the one it moved to, or `url` itself. */
  canonical(url: string): string {
    const row = this.db.get('SELECT feed_url FROM feed_aliases WHERE alias_url = ?', url);
    return row === undefined ? url : (row.feed_url as string);
  }

  /**
   * Makes the feed at `from` the feed at `to`, and `from` an alias of it. When `to`
   * already has a row, that row wins: `from` brings only the lists, items and swept
   * guids `to` lacks. Returns the URL the feed is kept under now.
   *
   * `from` may be any URL a user lists, so its items and swept guids carry over only
   * where `to` vouches for them: their guid is among the `served` guids of the feed
   * `to` just answered with. The rest are deleted, so a feed that redirects to another
   * cannot plant items in it.
   */
  move(from: string, to: string, served: ReadonlySet<string>): string {
    return this.db.transaction(() => {
      const isPublic = this.isOnPublicList(from);
      const target = this.moveTarget(from, to);
      this.keepOnlyServed(from, served);
      this.rekeyOrMerge(from, target);
      this.db.run(
        'INSERT INTO feed_aliases (alias_url, feed_url, is_public) VALUES (?, ?, ?)',
        from,
        target,
        Number(isPublic),
      );
      return target;
    });
  }

  /** The URLs that the feeds of a list had before, and whether anyone may know that they did. */
  formerUrls(opmlUrl: string): { url: string; feedUrl: string; isPublic: boolean }[] {
    return this.db
      .all(
        `SELECT alias_url, feed_url, is_public FROM feed_aliases JOIN list_feeds USING (feed_url)
         WHERE opml_url = ? ORDER BY alias_url`,
        opmlUrl,
      )
      .map((row) => ({
        url: row.alias_url as string,
        feedUrl: row.feed_url as string,
        isPublic: row.is_public === 1,
      }));
  }

  /** A public list names these URLs, so where the feeds moved is no secret any more. */
  publish(urls: string[]): void {
    this.db.run(
      `UPDATE feed_aliases SET is_public = 1
       WHERE is_public = 0 AND alias_url IN (SELECT value FROM json_each(?))`,
      JSON.stringify(urls),
    );
  }

  private isOnPublicList(feedUrl: string): boolean {
    const row = this.db.get(
      `SELECT 1 FROM list_feeds JOIN rivers USING (opml_url) WHERE feed_url = ? LIMIT 1`,
      feedUrl,
    );
    return row !== undefined;
  }

  /** `to`'s feed, unless that is `from`: then the feed moved back, and `to` is no alias. */
  private moveTarget(from: string, to: string): string {
    const target = this.canonical(to);
    if (target !== from) return target;
    this.db.run('DELETE FROM feed_aliases WHERE alias_url = ?', to);
    return to;
  }

  private keepOnlyServed(from: string, served: ReadonlySet<string>): void {
    const guids = JSON.stringify([...served]);
    for (const table of ['items', 'swept_items'] as const)
      this.db.run(
        `DELETE FROM ${table} WHERE feed_url = ?
         AND guid NOT IN (SELECT value FROM json_each(?))`,
        from,
        guids,
      );
  }

  /**
   * SQLite cannot cascade a key change, so the checks wait for the commit while the
   * rows move. A row `target` already has keeps it, and `from`'s copy goes with `from`.
   * The aliases of `from` move too, so every alias still names a feed row. A re-keyed
   * row forgets what `from` served, so the feed's title, links and validators come
   * only from `target`'s answer.
   */
  private rekeyOrMerge(from: string, target: string): void {
    this.db.run('PRAGMA defer_foreign_keys = ON');
    this.db.run(
      `UPDATE feeds SET feed_url = ?, title = '', html_url = '', description = '',
         pub_date = NULL, when_updated = NULL, etag = NULL, last_modified = NULL,
         push_json = NULL, fetched = 0
       WHERE feed_url = ? AND NOT EXISTS (SELECT 1 FROM feeds WHERE feed_url = ?)`,
      target,
      from,
      target,
    );
    for (const table of FEED_CHILDREN)
      this.db.run(`UPDATE OR IGNORE ${table} SET feed_url = ? WHERE feed_url = ?`, target, from);
    this.db.run('DELETE FROM feeds WHERE feed_url = ?', from);
  }
}
