import type { Database, Row } from '@wompland/sqlite';

import type { AppPassword, PasswordHashes } from '../app-passwords.ts';
import type { PersonId } from '../person.ts';
import { HOUR_MS } from '../time.ts';

/** The passwords of people's apps. Revoking one deletes it, which ends its token too. */
export class AppPasswordRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  add(person: PersonId, name: string, hashes: PasswordHashes, now: Date): void {
    this.db.run(
      `INSERT INTO app_passwords (person, name, password_hash, token_hash, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      person,
      name,
      hashes.password,
      hashes.token,
      now.getTime(),
    );
  }

  /** The newest first. */
  of(person: PersonId): AppPassword[] {
    return this.db
      .all('SELECT * FROM app_passwords WHERE person = ? ORDER BY id DESC', person)
      .map(toAppPassword);
  }

  /** Whose app this is, by the hash of what it sent. Notes that the password was used. */
  personWith(kind: keyof PasswordHashes, hash: string, now: Date): PersonId | undefined {
    const sql = `SELECT id, person FROM app_passwords WHERE ${kind}_hash = ?`;
    const row = this.db.get(sql, hash);
    if (row === undefined) return undefined;
    // To the hour is enough to tell which one is in use, and saves a write for each request.
    this.db.run(
      'UPDATE app_passwords SET last_used_at = ?1 WHERE id = ?2 AND ifnull(last_used_at, 0) <= ?3',
      now.getTime(),
      row.id!,
      now.getTime() - HOUR_MS,
    );
    return row.person as PersonId;
  }

  revoke(person: PersonId, id: number): void {
    this.db.run('DELETE FROM app_passwords WHERE person = ? AND id = ?', person, id);
  }
}

function toAppPassword(row: Row): AppPassword {
  return {
    id: row.id as number,
    name: row.name as string,
    createdAt: new Date(row.created_at as number),
    lastUsedAt: row.last_used_at === null ? undefined : new Date(row.last_used_at as number),
  };
}
