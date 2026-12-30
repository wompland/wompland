import type { Database, Row } from '@wompland/sqlite';

import type { IsoDate, ParsedOpml } from '../types.ts';
import { nullableString } from './database.ts';
import { storedError } from '../parse/limits.ts';

/** One document a list includes. Each list keeps its own copy. */
export interface IncludeKey {
  opmlUrl: string;
  includeUrl: string;
}

export interface IncludeRow extends IncludeKey {
  /** The last good copy, or null when no fetch has succeeded yet. */
  opml: ParsedOpml | null;
  etag: string | null;
  lastModified: string | null;
  whenChecked: IsoDate;
  whenFetched: IsoDate | null;
  errorString: string | null;
}

/** What one refresh learned about one include. */
export type IncludeCheck =
  | {
      url: string;
      kind: 'fetched';
      opml: ParsedOpml;
      etag?: string;
      lastModified?: string;
    }
  | { url: string; kind: 'not-modified' }
  | { url: string; kind: 'error'; message: string }
  /** It is not there for RiverWomp any more, so its last good copy is not kept. */
  | { url: string; kind: 'missing'; message: string }
  /** The refresh ran out of time for it, which says nothing about the document. */
  | { url: string; kind: 'unread'; message: string };

export class IncludeRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  get(key: IncludeKey): IncludeRow | undefined {
    const row = this.db.get(
      'SELECT * FROM list_includes WHERE opml_url = ? AND include_url = ?',
      key.opmlUrl,
      key.includeUrl,
    );
    return row && toIncludeRow(row);
  }

  record(opmlUrl: string, check: IncludeCheck, now: IsoDate): void {
    const key = { opmlUrl, includeUrl: check.url };
    if (check.kind === 'fetched') this.recordFetched(key, check, now);
    else if (check.kind === 'not-modified') this.recordNotModified(key, now);
    else if (check.kind === 'unread') this.recordUnread(key, { message: check.message, now });
    else {
      if (check.kind === 'missing') this.forgetCopy(key);
      this.recordError(key, { message: check.message, now });
    }
  }

  private forgetCopy(key: IncludeKey): void {
    this.db.run(
      `UPDATE list_includes SET opml_json = NULL, etag = NULL, last_modified = NULL,
         when_fetched = NULL
       WHERE opml_url = ? AND include_url = ?`,
      key.opmlUrl,
      key.includeUrl,
    );
  }

  private recordFetched(
    key: IncludeKey,
    fetched: { opml: ParsedOpml; etag?: string; lastModified?: string },
    now: IsoDate,
  ): void {
    this.db.run(
      `INSERT INTO list_includes
         (opml_url, include_url, opml_json, etag, last_modified, when_checked, when_fetched)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (opml_url, include_url) DO UPDATE SET opml_json = excluded.opml_json,
         etag = excluded.etag, last_modified = excluded.last_modified,
         when_checked = excluded.when_checked, when_fetched = excluded.when_fetched,
         error_string = NULL, ct_consecutive_errors = 0, failing_since = NULL`,
      ...[key.opmlUrl, key.includeUrl, JSON.stringify(fetched.opml)],
      ...[fetched.etag ?? null, fetched.lastModified ?? null, now, now],
    );
  }

  private recordNotModified(key: IncludeKey, now: IsoDate): void {
    this.db.run(
      `UPDATE list_includes SET when_checked = ?, error_string = NULL,
         ct_consecutive_errors = 0, failing_since = NULL
       WHERE opml_url = ? AND include_url = ?`,
      now,
      key.opmlUrl,
      key.includeUrl,
    );
  }

  /** Keeps the last good copy, if any, alongside the error. */
  private recordError(key: IncludeKey, error: { message: string; now: IsoDate }): void {
    this.db.run(
      `INSERT INTO list_includes
         (opml_url, include_url, when_checked, error_string, ct_consecutive_errors, failing_since)
       VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT (opml_url, include_url) DO UPDATE SET
         when_checked = excluded.when_checked, error_string = excluded.error_string,
         failing_since = iif(ct_consecutive_errors = 0, excluded.failing_since, failing_since),
         ct_consecutive_errors = ct_consecutive_errors + 1`,
      ...[key.opmlUrl, key.includeUrl, error.now, storedError(error.message), error.now],
    );
  }

  /** Leaves the run of failures as it was, and `when_checked` too, since nothing was learned. */
  private recordUnread(key: IncludeKey, unread: { message: string; now: IsoDate }): void {
    this.db.run(
      `INSERT INTO list_includes (opml_url, include_url, when_checked, error_string)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (opml_url, include_url) DO UPDATE SET error_string = excluded.error_string`,
      ...[key.opmlUrl, key.includeUrl, unread.now, storedError(unread.message)],
    );
  }

  /** Forgets the documents a list no longer includes. */
  retain(opmlUrl: string, includeUrls: string[]): void {
    this.db.run(
      `DELETE FROM list_includes WHERE opml_url = ?
       AND include_url NOT IN (SELECT value FROM json_each(?))`,
      opmlUrl,
      JSON.stringify(includeUrls),
    );
  }
}

function toIncludeRow(r: Row): IncludeRow {
  const opml = nullableString(r.opml_json);
  return {
    opmlUrl: r.opml_url as string,
    includeUrl: r.include_url as string,
    opml: opml === null ? null : (JSON.parse(opml) as ParsedOpml),
    etag: nullableString(r.etag),
    lastModified: nullableString(r.last_modified),
    whenChecked: r.when_checked as string,
    whenFetched: nullableString(r.when_fetched),
    errorString: nullableString(r.error_string),
  };
}
