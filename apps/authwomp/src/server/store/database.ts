import type { StatementSync } from 'node:sqlite';
import { DatabaseSync } from 'node:sqlite';
import {
  ADDED_COLUMNS,
  ADDED_INDEXES,
  EXPIRING_TABLES,
  TABLES_FROM_A_CODE,
  TABLES,
} from './tables.ts';

/** How long to wait while another process writes to the file, before giving up. */
const LOCK_TIMEOUT_MS = 5_000;

/** The SQLite file, brought up to the current tables, and the clock its rows are dated by. */
export class Database {
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  readonly #sqlite: DatabaseSync;

  constructor(path: string, now: () => number) {
    this.now = now;
    this.#sqlite = new DatabaseSync(path, { timeout: LOCK_TIMEOUT_MS });
    this.#sqlite.exec(TABLES);
    this.#addMissingColumns();
    this.#sqlite.exec(ADDED_INDEXES);
  }

  close(): void {
    this.#sqlite.close();
  }

  prepare(sql: string): StatementSync {
    return this.#sqlite.prepare(sql);
  }

  /** Runs `work` so that all of its writes happen, or none. Inside another transaction it is part of that one. */
  transaction<T>(work: () => T): T {
    if (this.#sqlite.isTransaction) return work();
    this.#sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      this.#sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  /** Now, as rows store it. */
  timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  /** Clears out what has expired. Called before anything that expires is added, so it never piles up. */
  deleteExpired(): void {
    const now = this.now();
    for (const table of EXPIRING_TABLES) {
      this.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).run(now);
    }
    const unused = TABLES_FROM_A_CODE.map(
      (table) => `code_hash NOT IN (SELECT code_hash FROM ${table})`,
    );
    this.prepare(
      `DELETE FROM redeemed_codes WHERE expires_at <= ? AND ${unused.join(' AND ')}`,
    ).run(now);
  }

  #addMissingColumns(): void {
    for (const [table, column, definition] of ADDED_COLUMNS) {
      const exists = this.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(
        table,
        column,
      );
      if (exists === undefined) {
        this.#sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
  }
}
