import type { Database, Row } from '@wompland/sqlite';
import type { SyncedPost } from '@wompland/domain';
import { log } from '@wompland/telemetry';

import { renderItem } from '../render/item-body.ts';
import { DAY, earlier, MINUTE } from '../time.ts';
import type { IsoDate, ItemRecord, ParsedItem } from '../types.ts';
import { nullableString } from './database.ts';
import { feedWindow, listWindow, selectFeedLandItems } from './feedland-items.ts';
import {
  contentHash,
  enclosureJson,
  outlineJson,
  toBodySource,
  toSyncedPost,
} from './item-record.ts';
import { selectRiverRows, type RiverRow } from './river-rows.ts';

type UpsertOutcome = 'added' | 'updated' | 'unchanged';

/** How many items a fetch added, and how many it changed. */
export interface UpsertCounts {
  added: number;
  updated: number;
}

export interface ItemWindow {
  now: IsoDate;
  /** Items published before this are skipped, so the TTL sweep and the next poll agree. */
  oldestAllowed: IsoDate;
}

/**
 * True when an item the sweep removed was published again since. Its date must be past the
 * first day of the TTL: an item dated ahead, which `parseDate` allows for a day, is swept by
 * when River first saw it and so before its own date expires. Some feeds date every item at the
 * time of the fetch, so an item dated in the last minute must also differ from the swept one.
 */
function isPublishedAgain(item: ParsedItem, sweptHash: string | null, window: ItemWindow): boolean {
  if (item.pubDate === undefined) return false;
  const published = Date.parse(item.pubDate);
  if (published < Date.parse(window.oldestAllowed) + DAY) return false;
  return published < Date.parse(window.now) - MINUTE || contentHash(item) !== sweptHash;
}

/**
 * The body of a stored row. A row whose render throws gets none, and the river shows
 * its title or the start of its text, so no row can stop River opening.
 */
function rebuiltBody(row: Row): string | null {
  try {
    return renderItem(toBodySource(row)).body;
  } catch (error) {
    log.warn(`item ${row.id as number}: body not rendered: ${String(error)}`);
    return null;
  }
}

/**
 * Stores items, each with the body and description `renderItem` makes of it. They
 * are built when the item is added or changed, so every row's body matches the row,
 * and a fetch that changes nothing renders nothing.
 */
export class ItemRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /**
   * Inserts new items and updates changed ones, and counts each kind.
   * No item is dated later than when River first saw it, or it would stay on top of the
   * river. Items past the TTL are skipped, and so are ones the sweep already removed, unless
   * they were published again.
   */
  upsertAll(feedUrl: string, items: ParsedItem[], window: ItemWindow): UpsertCounts {
    const counts = { added: 0, updated: 0 };
    for (const item of items) {
      if (item.pubDate !== undefined) this.dateUndated(feedUrl, item.guid, item.pubDate);
      const stored = { ...item, pubDate: earlier(item.pubDate ?? window.now, window.now) };
      if (stored.pubDate < window.oldestAllowed) continue;
      if (this.isSwept(feedUrl, item, window)) continue;
      const outcome = this.upsert(feedUrl, stored, window.now);
      if (outcome !== 'unchanged') counts[outcome]++;
    }
    return counts;
  }

  /**
   * Gives an item that has the time River first saw it for a date the one the feed has for it
   * now, when that is earlier. The sweep takes it when that is past the TTL.
   */
  private dateUndated(feedUrl: string, guid: string, pubDate: IsoDate): void {
    this.db.run(
      `UPDATE items SET pub_date = ?1
       WHERE feed_url = ?2 AND guid = ?3 AND pub_date = when_received AND pub_date > ?1`,
      pubDate,
      feedUrl,
      guid,
    );
  }

  /** Newest first, within FEEDLAND_CONTENT_BYTES. */
  forFeed(feedUrl: string, max: number): ItemRecord[] {
    return selectFeedLandItems(this.db, feedWindow(feedUrl, max));
  }

  /** The newest items from the list's feeds, newest first, within FEEDLAND_CONTENT_BYTES. */
  forRiver(opmlUrl: string, max: number): ItemRecord[] {
    return selectFeedLandItems(this.db, listWindow({ opmlUrl, max }));
  }

  /** An item as other womps get it. */
  synced(id: number): SyncedPost {
    const row = this.db.get(
      `SELECT i.*, f.id AS feed_id FROM items i JOIN feeds f USING (feed_url) WHERE i.id = ?`,
      id,
    );
    if (row === undefined) throw new Error(`No item ${id}`);
    return toSyncedPost(row);
  }

  /** `forRiver` as `<river-river>` shows it, or only the items of one folder's feeds. */
  riverRows(opmlUrl: string, max: number, folder?: string): RiverRow[] {
    return selectRiverRows(this.db, { opmlUrl, max }, folder);
  }

  /**
   * Deletes expired items. Ones dated when River first saw them, or in the minute before,
   * are remembered, so the next poll does not take them for new posts.
   */
  deletePublishedBefore(cutoff: IsoDate, now: IsoDate): number {
    this.db.run(
      `INSERT INTO swept_items (feed_url, guid, seen_at, content_hash)
       SELECT feed_url, guid, ?, content_hash FROM items WHERE pub_date < ?
         AND pub_date >= strftime('%Y-%m-%dT%H:%M:%fZ', when_received, '-1 minute')
       ON CONFLICT (feed_url, guid) DO UPDATE
         SET seen_at = excluded.seen_at, content_hash = excluded.content_hash`,
      now,
      cutoff,
    );
    return this.db.run('DELETE FROM items WHERE pub_date < ?', cutoff);
  }

  /**
   * Builds every stored item's body again, from its row. The rows are read one at a
   * time, so no more than one item is in memory however much the table holds. The
   * time this takes grows with the source fields and descriptions stored.
   */
  renderAll(): void {
    const next = (after: number) =>
      this.db.get(
        `SELECT id, guid, title, link, description, markdowntext, outline_json
         FROM items WHERE id > ? ORDER BY id LIMIT 1`,
        after,
      );
    for (let row = next(0); row !== undefined; row = next(row.id as number))
      this.db.run(
        'UPDATE items SET body_html = ? WHERE id = ?',
        rebuiltBody(row),
        row.id as number,
      );
  }

  /** Forgets swept guids no fetch has seen since `cutoff`. */
  forgetSweptBefore(cutoff: IsoDate): number {
    return this.db.run('DELETE FROM swept_items WHERE seen_at < ?', cutoff);
  }

  /**
   * True when the sweep removed this item, and notes that the feed still carries it. Forgets
   * one that was published again, since it is stored from then on.
   */
  private isSwept(feedUrl: string, item: ParsedItem, window: ItemWindow): boolean {
    const swept = this.db.get(
      'SELECT content_hash FROM swept_items WHERE feed_url = ? AND guid = ?',
      feedUrl,
      item.guid,
    );
    if (swept === undefined) return false;
    if (isPublishedAgain(item, nullableString(swept.content_hash), window)) {
      this.db.run('DELETE FROM swept_items WHERE feed_url = ? AND guid = ?', feedUrl, item.guid);
      return false;
    }
    this.db.run(
      'UPDATE swept_items SET seen_at = ? WHERE feed_url = ? AND guid = ?',
      window.now,
      feedUrl,
      item.guid,
    );
    return true;
  }

  /**
   * The hash is of the item as the feed sent it, so an item the feed has not changed
   * is found unchanged before anything is rendered.
   */
  private upsert(
    feedUrl: string,
    item: ParsedItem & { pubDate: IsoDate },
    now: IsoDate,
  ): UpsertOutcome {
    const row = this.db.get(
      'SELECT id, content_hash FROM items WHERE feed_url = ? AND guid = ?',
      feedUrl,
      item.guid,
    );
    const stamp = { now, hash: contentHash(item) };
    if (row === undefined) {
      this.insert(feedUrl, item, stamp);
      return 'added';
    }
    const isChanged = row.content_hash !== stamp.hash;
    if (isChanged) this.update(row.id as number, item, stamp);
    // Alone these are not an update, because River's own pages do not show them.
    this.setCopied(row.id as number, item);
    return isChanged ? 'updated' : 'unchanged';
  }

  private insert(
    feedUrl: string,
    item: ParsedItem & { pubDate: IsoDate },
    stamp: { now: IsoDate; hash: string },
  ): void {
    const { body, description } = renderItem(item);
    this.db.run(
      `INSERT INTO items (feed_url, guid, title, link, description, pub_date, when_received,
         when_updated, enclosure_json, markdowntext, outline_json, content_hash, body_html, author,
         content)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      feedUrl,
      item.guid,
      item.title ?? null,
      item.link ?? null,
      description ?? null,
      item.pubDate,
      stamp.now,
      stamp.now,
      enclosureJson(item),
      item.markdowntext ?? null,
      outlineJson(item),
      stamp.hash,
      body,
      item.author ?? null,
      item.content ?? null,
    );
  }

  private update(id: number, item: ParsedItem, stamp: { now: IsoDate; hash: string }): void {
    const { body, description } = renderItem(item);
    this.db.run(
      `UPDATE items SET title = ?, link = ?, description = ?, enclosure_json = ?,
         markdowntext = ?, outline_json = ?, when_updated = ?, content_hash = ?,
         body_html = ?
       WHERE id = ?`,
      item.title ?? null,
      item.link ?? null,
      description ?? null,
      enclosureJson(item),
      item.markdowntext ?? null,
      outlineJson(item),
      stamp.now,
      stamp.hash,
      body,
      id,
    );
  }

  /** Stores what only the womps that copy posts get. */
  private setCopied(id: number, { author, content }: ParsedItem): void {
    this.db.run(
      `UPDATE items SET author = ?1, content = ?2
       WHERE id = ?3 AND (author IS NOT ?1 OR content IS NOT ?2)`,
      author ?? null,
      content ?? null,
      id,
    );
  }
}
