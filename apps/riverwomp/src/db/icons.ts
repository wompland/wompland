import type { Database, Row } from '@wompland/sqlite';

import type { IconAnswer } from '../icons/find-icon.ts';
import type { IconImage } from '../icons/image.ts';
import { siteOf, type Site } from '../icons/site.ts';
import type { IsoDate } from '../types.ts';

/** A feed's icon, as far as River knows. `unknown` until its site first gives an answer. */
export type FeedIcon = { kind: 'image'; image: IconImage } | { kind: 'none' } | { kind: 'unknown' };

export interface DueIcon {
  site: Site;
  /** How many checks in a row have failed. */
  failures: number;
  /** Whether a public list has a feed of this site. */
  isPublic: boolean;
}

/** One icon for each site of the feeds on the lists. */
export class IconRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Which icon belongs to a feed, by the URL it is kept under. */
  forFeed(feedUrl: string): FeedIcon {
    const feed = this.db.get('SELECT feed_url, html_url FROM feeds WHERE feed_url = ?', feedUrl);
    const site = feed && siteOfRow(feed);
    if (site === undefined) return { kind: 'none' };
    const row = this.db.get('SELECT answered, type, image FROM site_icons WHERE site = ?', site);
    if (!row?.answered) return { kind: 'unknown' };
    if (row.image === null) return { kind: 'none' };
    return {
      kind: 'image',
      image: { type: row.type as string, bytes: row.image as Uint8Array },
    };
  }

  /** Makes the table hold just the sites of listed feeds. A site that is new is due at once. */
  syncSites(now: IsoDate): void {
    const sites = JSON.stringify([...this.sitesOn('SELECT opml_url FROM lists')]);
    this.db.transaction(() => {
      this.db.run(
        'DELETE FROM site_icons WHERE site NOT IN (SELECT value FROM json_each(?))',
        sites,
      );
      this.db.run(
        `INSERT OR IGNORE INTO site_icons (site, next_check_at)
         SELECT value, ? FROM json_each(?)`,
        now,
        sites,
      );
    });
  }

  /** The sites to ask for an icon, longest due first. */
  due(now: IsoDate, limit: number): DueIcon[] {
    const publicSites = this.sitesOn('SELECT opml_url FROM rivers');
    return this.db
      .all(
        `SELECT site, failures FROM site_icons WHERE next_check_at <= ?
         ORDER BY next_check_at LIMIT ?`,
        now,
        limit,
      )
      .map((row) => {
        const site = row.site as string;
        return { site, failures: row.failures as number, isPublic: publicSites.has(site) };
      });
  }

  /** A failure keeps what was known. */
  record(site: Site, answer: IconAnswer, nextCheckAt: IsoDate): void {
    if (answer.kind === 'failed') {
      this.db.run(
        'UPDATE site_icons SET failures = failures + 1, next_check_at = ? WHERE site = ?',
        nextCheckAt,
        site,
      );
      return;
    }
    const image = answer.kind === 'image' ? answer.image : undefined;
    this.db.run(
      `UPDATE site_icons SET answered = 1, type = ?, image = ?, failures = 0, next_check_at = ?
       WHERE site = ?`,
      image?.type ?? null,
      image?.bytes ?? null,
      nextCheckAt,
      site,
    );
  }

  /** The sites of the feeds on the lists that a query selects. */
  private sitesOn(lists: string): Set<Site> {
    const feeds = this.db.all(
      `SELECT feed_url, html_url FROM feeds
       WHERE feed_url IN (SELECT feed_url FROM list_feeds WHERE opml_url IN (${lists}))`,
    );
    return new Set(feeds.map(siteOfRow).filter((site) => site !== undefined));
  }
}

const siteOfRow = (row: Row): Site | undefined =>
  siteOf({ htmlUrl: row.html_url as string, feedUrl: row.feed_url as string });
