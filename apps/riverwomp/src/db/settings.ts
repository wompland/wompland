import type { Database } from '@wompland/sqlite';
import { nullableString } from './database.ts';

/** Small values River must remember across restarts. */
export class SettingsRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  get(key: string): string | undefined {
    const value = this.db.get('SELECT value FROM settings WHERE key = ?', key)?.value;
    return nullableString(value) ?? undefined;
  }

  set(key: string, value: string): void {
    this.db.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }
}
