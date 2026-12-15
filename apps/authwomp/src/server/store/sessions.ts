import type { UserId } from '../../core/ids.ts';
import { hashToken, randomToken } from '../../core/ids.ts';
import type { Database } from './database.ts';

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60_000;

export interface Session {
  userId: UserId;
  /** When the person signed in, in seconds since the epoch, for the `auth_time` claim. */
  authTime: number;
}

/** Browser sessions, stored only as the hash of the id in the cookie. */
export class SessionStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Starts a session and returns its id, which only the browser cookie holds. */
  create(userId: UserId): string {
    this.#db.deleteExpired();
    const id = randomToken();
    const now = this.#db.now();
    this.#db
      .prepare('INSERT INTO sessions (id_hash, user_id, auth_time, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(id), userId, Math.floor(now / 1000), now + SESSION_LIFETIME_MS);
    return id;
  }

  find(id: string): Session | undefined {
    const row = this.#db
      .prepare('SELECT user_id, auth_time FROM sessions WHERE id_hash = ? AND expires_at > ?')
      .get(hashToken(id), this.#db.now());
    if (row === undefined) return undefined;
    return { userId: row['user_id'] as UserId, authTime: Number(row['auth_time']) };
  }

  /** Signs the user out of every browser. */
  deleteAllFor(userId: UserId): void {
    this.#db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  delete(id: string): void {
    this.#db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hashToken(id));
  }
}
