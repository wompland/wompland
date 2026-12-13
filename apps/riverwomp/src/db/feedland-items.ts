import type { SQLInputValue } from 'node:sqlite';

import { htmlSafeText } from '../parse/html.ts';
import type { ItemRecord } from '../types.ts';
import { toItemRecord } from './item-record.ts';
import type { Database, Row } from './database.ts';
import type { RiverWindow } from './river-rows.ts';

/**
 * Bytes of description one FeedLand response sends, as stored. Newest first, an item
 * is sent whole while it and the items before it fit, and past them with the start of
 * its description as text. JSON escapes make the response at most six times this. A
 * river of real feeds stores about 130 KB.
 */
export const FEEDLAND_CONTENT_BYTES = 4 * 1024 * 1024;
/** Characters of description read for an item past the room, and of text sent for it. */
const PREVIEW_MARKUP = 4 * 1024;
const PREVIEW_LENGTH = 1_000;

/** A newest-first `FROM … WHERE … ORDER BY … LIMIT` over `items i`, and its parameters. */
export interface ItemWindowQuery {
  sql: string;
  params: SQLInputValue[];
}

export const feedWindow = (feedUrl: string, max: number): ItemWindowQuery => ({
  sql: 'FROM items i WHERE i.feed_url = ? ORDER BY i.pub_date DESC, i.id DESC LIMIT ?',
  params: [feedUrl, max],
});

export const listWindow = ({ opmlUrl, since, max }: RiverWindow): ItemWindowQuery => ({
  sql: `FROM items i JOIN list_feeds lf ON lf.feed_url = i.feed_url
    WHERE lf.opml_url = ? AND i.pub_date >= ?
    ORDER BY i.pub_date DESC, i.id DESC LIMIT ?`,
  params: [opmlUrl, since, max],
});

/**
 * The window, with each row's description summed newest first. Sizes come from the
 * row headers, and only a row that fits is read whole.
 */
const feedLandSql = (window: string): string => `
  SELECT w.id, w.feed_url, w.guid, w.title, w.link, w.pub_date, w.when_received,
    w.when_updated, w.enclosure_json, w.fits,
    iif(w.fits, c.description, substr(c.description, 1, ${PREVIEW_MARKUP})) AS description,
    length(c.description) > ${PREVIEW_MARKUP} AS longer
  FROM (
    SELECT *, sum(description_size) OVER (
        ORDER BY pub_date DESC, id DESC ROWS UNBOUNDED PRECEDING) <= ? AS fits
    FROM (
      SELECT i.id, i.feed_url, i.guid, i.title, i.link, i.pub_date, i.when_received,
        i.when_updated, i.enclosure_json,
        coalesce(octet_length(i.description), 0) AS description_size
      ${window})) w
  JOIN items c ON c.id = w.id
  ORDER BY w.pub_date DESC, w.id DESC`;

/**
 * The window's items as FeedLand's API sends them, within FEEDLAND_CONTENT_BYTES. An
 * item's `markdowntext` and `outline` are never sent: a FeedLand client writes them
 * into its page as they are.
 */
export function selectFeedLandItems(db: Database, window: ItemWindowQuery): ItemRecord[] {
  return db
    .all(feedLandSql(window.sql), FEEDLAND_CONTENT_BYTES, ...window.params)
    .map((row) =>
      row.fits === 1 ? toItemRecord(row) : toItemRecord({ ...row, description: preview(row) }),
    );
}

/** Tags dropped and text escaped, so no cut can leave half a tag. */
function preview(row: Row): string {
  const text = htmlSafeText((row.description as string | null) ?? '', PREVIEW_LENGTH) ?? '';
  return row.longer === 1 && !text.endsWith('…') ? `${text}…` : text;
}
