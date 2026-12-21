import type { Enclosure, IsoDate } from '../types.ts';
import type { Database, Row } from './database.ts';

/** Characters of an item's title and description that `<river-river>` is sent. */
export const RIVER_PREVIEW_LENGTH = 1_000;

/**
 * What `<river-river>` shows of a stored item. The title and description are cut to
 * RIVER_PREVIEW_LENGTH, so reading a river never copies a whole description.
 */
export interface RiverRow {
  id: number;
  feedUrl: string;
  whenReceived: IsoDate;
  whenUpdated: IsoDate;
  title?: string;
  link?: string;
  enclosure?: Enclosure;
  preview: string;
  /** The item's stored body. A row whose render threw has none. */
  body?: string;
}

const RIVER_SQL = `SELECT i.id, i.feed_url, i.when_received, i.when_updated, i.link,
    i.enclosure_json, substr(i.title, 1, ?1) AS title,
    substr(i.description, 1, ?1) AS preview,
    i.body_html AS body
  FROM items i JOIN list_feeds lf ON lf.feed_url = i.feed_url
  WHERE lf.opml_url = ?2 AND (?4 IS NULL OR EXISTS (
    SELECT 1 FROM json_each(lf.folders_json) folder WHERE folder.value ->> '$.title' = ?4))
  ORDER BY i.pub_date DESC, i.id DESC LIMIT ?3`;

/** A list's `max` newest items, newest first. */
export interface RiverWindow {
  opmlUrl: string;
  max: number;
}

/** Only from the feeds in `folder`, when there is one. */
export function selectRiverRows(
  db: Database,
  { opmlUrl, max }: RiverWindow,
  folder?: string,
): RiverRow[] {
  return db.all(RIVER_SQL, RIVER_PREVIEW_LENGTH, opmlUrl, max, folder ?? null).map(toRiverRow);
}

function toRiverRow(r: Row): RiverRow {
  const row: RiverRow = {
    id: r.id as number,
    feedUrl: r.feed_url as string,
    whenReceived: r.when_received as string,
    whenUpdated: r.when_updated as string,
    preview: (r.preview as string | null) ?? '',
  };
  if (r.title !== null) row.title = r.title as string;
  if (r.link !== null) row.link = r.link as string;
  if (r.enclosure_json !== null)
    row.enclosure = JSON.parse(r.enclosure_json as string) as Enclosure;
  if (r.body !== null) row.body = r.body as string;
  return row;
}
