import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { MIGRATIONS } from './schema.ts';

export type Row = Record<string, SQLInputValue>;

/** A thin query layer over node:sqlite that every repository shares. */
export class Database {
  private readonly db: DatabaseSync;

  /** One that is only read is taken as it is, also while ReaderWomp writes to it. */
  constructor(path: string, { readOnly = false } = {}) {
    this.db = new DatabaseSync(path, { readOnly });
    this.db.exec('PRAGMA busy_timeout = 5000');
    if (readOnly) return;
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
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

  /** How many rows have changed since the database was opened. */
  totalChanges(): number {
    return Number(this.get('SELECT total_changes() AS n')?.n);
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
