import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type Row = Record<string, SQLInputValue>;

/** Changes the text of a column. */
export type TextFunction = (text: string) => string;

export type DatabaseOptions =
  | {
      /** Each runs once, in order. */
      migrations: readonly string[];
      /** What migrations can call on a column, by name. A value that is not text stays as it is. */
      textFunctions?: Record<string, TextFunction>;
    }
  /** Takes the file as it is, also while a womp writes to it. */
  | { readOnly: true };

/** A thin query layer over node:sqlite that every repository of a womp shares. */
export class Database {
  private readonly db: DatabaseSync;
  private readonly readOnly: boolean;

  constructor(path: string, options: DatabaseOptions) {
    this.readOnly = 'readOnly' in options;
    this.db = new DatabaseSync(path, { readOnly: this.readOnly });
    this.db.exec('PRAGMA busy_timeout = 5000');
    if ('readOnly' in options) return;
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.defineTextFunctions(options.textFunctions ?? {});
    this.migrate(options.migrations);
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
      if (!this.readOnly) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      this.db.close();
    }
  }

  private defineTextFunctions(functions: Record<string, TextFunction>): void {
    for (const [name, change] of Object.entries(functions)) {
      this.db.function(name, { deterministic: true }, (value) =>
        typeof value === 'string' ? change(value) : value,
      );
    }
  }

  private migrate(migrations: readonly string[]): void {
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    const applied = new Set(
      this.all('SELECT version FROM schema_migrations').map((r) => r.version),
    );
    migrations.forEach((sql, index) => {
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
