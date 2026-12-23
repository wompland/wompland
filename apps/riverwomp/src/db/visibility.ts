import type { OwnerId } from '../owner.ts';
import type { Database } from './database.ts';
import type { River } from './rivers.ts';

/** Who asks to see something: a person, or `ANYONE` when it is not known who. */
export type Viewer = OwnerId | undefined;

/** What this viewer may see, everyone may. */
export const ANYONE: Viewer = undefined;

/** The lists a viewer may see. Its one parameter is the viewer, or null for anyone. */
export const VISIBLE_LISTS = `
  SELECT opml_url FROM rivers
  UNION ALL SELECT opml_url FROM private_rivers WHERE owner = ?`;

/**
 * The one place that says who may see a river, a list or a feed. A public river shows its
 * list and the feeds on it to everyone, and a private one shows them to its owner. A list or
 * feed that no river shows the viewer must look like one that RiverWomp does not have.
 */
export class VisibilityRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  maySeeRiver(river: River, viewer: Viewer): boolean {
    return !river.isPrivate || river.owner === viewer;
  }

  maySeeList(opmlUrl: string, viewer: Viewer): boolean {
    const row = this.db.get(
      `SELECT 1 FROM lists WHERE opml_url = ? AND opml_url IN (${VISIBLE_LISTS})`,
      opmlUrl,
      viewer ?? null,
    );
    return row !== undefined;
  }

  /**
   * The URL that a feed the viewer may see is kept under, by any URL it had. An old URL that
   * only private rivers named leads nowhere for anyone else, also when the new one is public.
   */
  visibleFeed(url: string, viewer: Viewer): string | undefined {
    const alias = this.db.get(
      'SELECT feed_url, is_public FROM feed_aliases WHERE alias_url = ?',
      url,
    );
    const feedUrl = (alias?.feed_url as string | undefined) ?? url;
    const lists =
      alias?.is_public === 0
        ? 'SELECT opml_url FROM private_rivers WHERE owner = ?'
        : VISIBLE_LISTS;
    const row = this.db.get(
      `SELECT 1 FROM list_feeds WHERE feed_url = ? AND opml_url IN (${lists}) LIMIT 1`,
      feedUrl,
      viewer ?? null,
    );
    return row && feedUrl;
  }

  /** Whether anyone may learn that RiverWomp follows this list or feed. */
  isPublic(resourceUrl: string): boolean {
    return (
      this.maySeeList(resourceUrl, ANYONE) || this.visibleFeed(resourceUrl, ANYONE) !== undefined
    );
  }
}
