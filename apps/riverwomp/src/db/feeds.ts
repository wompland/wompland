import type { FeedPush, FeedRecord, IsoDate, ParsedFeed } from '../types.ts';
import { nullableString, type Database, type Row } from './database.ts';
import type { ItemRepository, ItemWindow } from './items.ts';
import { storedError } from '../parse/limits.ts';
import { ANYONE, VISIBLE_LISTS, type Viewer } from './visibility.ts';

export interface FeedPollState {
  feedUrl: string;
  etag: string | null;
  lastModified: string | null;
  ctConsecutiveErrors: number;
  fetched: boolean;
  whenChecked: IsoDate | null;
  /** Null until a full fetch has recorded it. */
  push: FeedPush | null;
}

export interface CheckOutcome {
  now: IsoDate;
  nextCheckAt: IsoDate;
}

export interface FetchedFeedMeta extends ItemWindow, CheckOutcome {
  etag?: string;
  lastModified?: string;
}

/** A feed as other womps know it. */
export interface SyncedFeed extends FeedRecord {
  /** Stays the same when the feed moves. */
  id: number;
}

/** What a feed shows, once it answered 410 Gone, in place of its last error. */
const GONE_ERROR = 'Gone (HTTP 410): no longer polled';

/** Joins in the OPML outline so an unfetched feed still has a title and link. */
const SELECT_WITH_OUTLINE = `
  SELECT f.*, lf.title AS opml_title, lf.html_url AS opml_html_url,
         lf.description AS opml_description
  FROM feeds f JOIN list_feeds lf ON lf.feed_url = f.feed_url`;

export class FeedRepository {
  private readonly db: Database;
  private readonly items: ItemRepository;

  constructor(db: Database, items: ItemRepository) {
    this.db = db;
    this.items = items;
  }

  /** The list's feeds in OPML order. */
  forList(opmlUrl: string): FeedRecord[] {
    return this.db
      .all(`${SELECT_WITH_OUTLINE} WHERE lf.opml_url = ? ORDER BY lf.position`, opmlUrl)
      .map(toFeedRecord);
  }

  /**
   * The list's feeds with the ids that other womps know them by. A list can write one address in
   * two ways, which River keeps as two feeds. Other womps get only the older of them.
   */
  syncedFor(opmlUrl: string): SyncedFeed[] {
    const feeds = new Map<string, SyncedFeed>();
    for (const row of this.db.all(
      `${SELECT_WITH_OUTLINE} WHERE lf.opml_url = ? ORDER BY f.id`,
      opmlUrl,
    )) {
      const feed = { ...toFeedRecord(row), id: row.id as number };
      const address = new URL(feed.feedUrl).href;
      if (!feeds.has(address)) feeds.set(address, feed);
    }
    return [...feeds.values()];
  }

  /**
   * Any tracked feed, listed or not. What an outline calls it comes only from a list the
   * viewer may see. Whether they may see the feed is for `VisibilityRepository` to say.
   */
  get(feedUrl: string, viewer: Viewer = ANYONE): FeedRecord | undefined {
    const row =
      this.db.get(
        `${SELECT_WITH_OUTLINE} WHERE f.feed_url = ? AND lf.opml_url IN (${VISIBLE_LISTS}) LIMIT 1`,
        feedUrl,
        viewer ?? null,
      ) ?? this.db.get('SELECT * FROM feeds WHERE feed_url = ?', feedUrl);
    return row && toFeedRecord(row);
  }

  /** Listed feeds that are not gone and whose next check has come, soonest first. */
  due(now: IsoDate, limit: number): FeedPollState[] {
    return this.db
      .all(
        `SELECT f.* FROM feeds f
         WHERE f.next_check_at <= ? AND f.gone_at IS NULL
           AND EXISTS (SELECT 1 FROM list_feeds lf WHERE lf.feed_url = f.feed_url)
         ORDER BY f.next_check_at LIMIT ?`,
        now,
        limit,
      )
      .map(toPollState);
  }

  /** The list's feeds that nothing has fetched yet, or tried to. */
  neverChecked(opmlUrl: string): string[] {
    return this.db
      .all(
        `SELECT f.feed_url FROM feeds f JOIN list_feeds lf ON lf.feed_url = f.feed_url
         WHERE lf.opml_url = ? AND f.when_checked IS NULL`,
        opmlUrl,
      )
      .map((row) => row.feed_url as string);
  }

  /** A gone feed has none, so nothing fetches it again: not the timer, a push or a list. */
  pollState(feedUrl: string): FeedPollState | undefined {
    const row = this.db.get('SELECT * FROM feeds WHERE feed_url = ? AND gone_at IS NULL', feedUrl);
    return row && toPollState(row);
  }

  /** Pulls the next check forward to now, for push notifications and new members. */
  checkSoon(feedUrl: string, now: IsoDate): void {
    this.db.run(
      'UPDATE feeds SET next_check_at = ? WHERE feed_url = ? AND next_check_at > ?',
      now,
      feedUrl,
      now,
    );
  }

  setNextCheck(feedUrl: string, nextCheckAt: IsoDate): void {
    this.db.run('UPDATE feeds SET next_check_at = ? WHERE feed_url = ?', nextCheckAt, feedUrl);
  }

  recordNotModified(feedUrl: string, outcome: CheckOutcome): void {
    this.db.run(
      `UPDATE feeds SET when_checked = ?, next_check_at = ?, ct_consecutive_errors = 0,
         failing_since = NULL, error_string = NULL
       WHERE feed_url = ?`,
      outcome.now,
      outcome.nextCheckAt,
      feedUrl,
    );
  }

  recordError(feedUrl: string, outcome: CheckOutcome & { message: string }): void {
    this.db.run(
      `UPDATE feeds SET when_checked = ?, next_check_at = ?, ct_errors = ct_errors + 1,
         failing_since = iif(ct_consecutive_errors = 0, ?, failing_since),
         ct_consecutive_errors = ct_consecutive_errors + 1, error_string = ?
       WHERE feed_url = ?`,
      outcome.now,
      outcome.nextCheckAt,
      outcome.now,
      storedError(outcome.message),
      feedUrl,
    );
  }

  recordGone(feedUrl: string, now: IsoDate): void {
    this.db.run(
      `UPDATE feeds SET gone_at = ?, when_checked = ?, ct_errors = ct_errors + 1,
         failing_since = iif(ct_consecutive_errors = 0, ?, failing_since),
         ct_consecutive_errors = ct_consecutive_errors + 1, error_string = ?
       WHERE feed_url = ?`,
      now,
      now,
      now,
      GONE_ERROR,
      feedUrl,
    );
  }

  /**
   * Stores a fetched feed and its items, and clears any gone mark, since the feed
   * answered. Returns how many items were new or changed.
   */
  recordFetched(feedUrl: string, feed: ParsedFeed, meta: FetchedFeedMeta): number {
    return this.db.transaction(() => {
      const firstFetch = !this.wasFetched(feedUrl);
      const counts = this.items.upsertAll(feedUrl, feed.items, meta);
      this.saveChannel(feedUrl, feed, meta);
      this.advanceWhenUpdated(
        feedUrl,
        lastPosted(feed, { added: counts.added, firstFetch, now: meta.now }),
      );
      return counts.added + counts.updated;
    });
  }

  private wasFetched(feedUrl: string): boolean {
    return this.db.get('SELECT fetched FROM feeds WHERE feed_url = ?', feedUrl)?.fetched === 1;
  }

  /** Deletes feeds that left their last list before `cutoff`. */
  deleteUnlistedBefore(cutoff: IsoDate): number {
    return this.db.run(
      `DELETE FROM feeds WHERE when_last_listed < ?
       AND NOT EXISTS (SELECT 1 FROM list_feeds lf WHERE lf.feed_url = feeds.feed_url)`,
      cutoff,
    );
  }

  /** Moves `whenUpdated` forward only, so a feed that drops its newest post keeps its date. */
  private advanceWhenUpdated(feedUrl: string, candidate: IsoDate | undefined): void {
    if (candidate === undefined) return;
    this.db.run(
      `UPDATE feeds SET when_updated = ?
       WHERE feed_url = ? AND (when_updated IS NULL OR when_updated < ?)`,
      candidate,
      feedUrl,
      candidate,
    );
  }

  private saveChannel(feedUrl: string, feed: ParsedFeed, meta: FetchedFeedMeta): void {
    this.db.run(
      `UPDATE feeds SET
         title = COALESCE(NULLIF(?, ''), title), html_url = COALESCE(NULLIF(?, ''), html_url),
         description = COALESCE(?, description), pub_date = ?, when_checked = ?,
         next_check_at = ?, etag = ?, last_modified = ?, ct_consecutive_errors = 0,
         failing_since = NULL, error_string = NULL, fetched = 1, push_json = ?, gone_at = NULL
       WHERE feed_url = ?`,
      feed.title ?? '',
      feed.link ?? '',
      feed.description ?? null,
      feed.pubDate ?? null,
      meta.now,
      meta.nextCheckAt,
      meta.etag ?? null,
      meta.lastModified ?? null,
      JSON.stringify({ hub: feed.hub, self: feed.self, cloud: feed.cloud }),
      feedUrl,
    );
  }
}

/**
 * When the blog last posted. As in FeedLand, a fetch that finds new items makes it now,
 * since item dates can lag: some feeds date posts at midnight. A feed's first fetch
 * finds every item new, so it uses its newest dated item instead, older than the TTL
 * or not, and a quiet blog keeps its place in the blogroll. New undated items count as now.
 */
function lastPosted(
  feed: ParsedFeed,
  fetch: { added: number; firstFetch: boolean; now: IsoDate },
): IsoDate | undefined {
  const dates = feed.items.map((item) => item.pubDate).filter((d) => d !== undefined);
  const newest = dates.sort().at(-1);
  const undated = dates.length < feed.items.length;
  const postedNow = fetch.added > 0 && (!fetch.firstFetch || undated);
  return postedNow ? fetch.now : newest;
}

/** Before the first successful fetch, the OPML outline's values stand in. */
function preferFetched(r: Row, column: string): string {
  const fetchedValue = r.fetched === 1 ? (r[column] as string) : '';
  return fetchedValue || nullableString(r[`opml_${column}`]) || (r[column] as string);
}

function toFeedRecord(r: Row): FeedRecord {
  const htmlUrl = preferFetched(r, 'html_url');
  return {
    feedUrl: r.feed_url as string,
    title: preferFetched(r, 'title'),
    htmlUrl,
    link: htmlUrl,
    description: preferFetched(r, 'description'),
    whenCreated: r.when_created as string,
    whenUpdated: nullableString(r.when_updated),
    pubDate: nullableString(r.pub_date),
    whenChecked: nullableString(r.when_checked),
    ctErrors: r.ct_errors as number,
    ctConsecutiveErrors: r.ct_consecutive_errors as number,
    errorString: nullableString(r.error_string),
  };
}

function toPollState(r: Row): FeedPollState {
  return {
    feedUrl: r.feed_url as string,
    etag: nullableString(r.etag),
    lastModified: nullableString(r.last_modified),
    ctConsecutiveErrors: r.ct_consecutive_errors as number,
    fetched: r.fetched === 1,
    whenChecked: nullableString(r.when_checked),
    push: r.push_json === null ? null : (JSON.parse(r.push_json as string) as FeedPush),
  };
}
