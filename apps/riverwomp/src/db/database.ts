import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { decodedFeedUrl, decodedLink } from '../parse/decoded-url.ts';
import { storedMarkup } from '../parse/html.ts';
import { MIGRATIONS } from './schema.ts';

export type Row = Record<string, SQLInputValue>;

/** A thin query layer over node:sqlite that every repository shares. */
export class Database {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.defineTextFunction('stored_markup', storedMarkup);
    this.defineTextFunction('decoded_link', decodedLink);
    this.defineTextFunction('decoded_feed_url', decodedFeedUrl);
    this.migrate();
  }

  all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params);
  }

  get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params);
  }

  /** Returns the number of rows changed. */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes);
  }

  /** Inside another transaction, `work` joins it. */
  transaction<T>(work: () => T): T {
    if (this.db.isTransaction) return work();
    this.db.exec('BEGIN');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      this.db.close();
    }
  }

  /** Lets migrations call `change` on a column. A value that is not text stays as it is. */
  private defineTextFunction(name: string, change: (text: string) => string): void {
    this.db.function(name, { deterministic: true }, (value) =>
      typeof value === 'string' ? change(value) : value,
    );
  }

  private migrate(): void {
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    const applied = new Set(
      this.all('SELECT version FROM schema_migrations').map((r) => r.version),
    );
    MIGRATIONS.forEach((sql, index) => {
      const version = index + 1;
      if (!applied.has(version)) this.applyMigration(version, sql);
    });
  }

  private applyMigration(version: number, sql: string): void {
    this.transaction(() => {
      this.db.exec(sql);
      this.run(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        version,
        new Date().toISOString(),
      );
    });
  }
}

export const nullableString = (value: SQLInputValue | undefined): string | null =>
  value === null || value === undefined ? null : (value as string);
