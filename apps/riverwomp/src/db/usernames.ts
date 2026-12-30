import type { Database } from '@wompland/sqlite';

import { ownerId, type OwnerId } from '../owner.ts';

/**
 * The usernames people have held. AuthWomp owns them and lets people change them, so
 * rivers belong to account ids, and this only maps names to them.
 */
export class UsernameRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /**
   * Remembers that AuthWomp confirmed `owner` as the holder of `username` at
   * `confirmedAt`, in seconds. Older names stay, so their URLs can redirect,
   * until someone else is confirmed later as the holder. An older sign-in that
   * still carries a name its holder gave up changes nothing.
   */
  recordUsername(owner: OwnerId, username: string, confirmedAt: number): void {
    this.db.run(
      `INSERT INTO usernames (username, owner, confirmed_at) VALUES (?, ?, ?)
       ON CONFLICT (username) DO UPDATE SET owner = excluded.owner,
         confirmed_at = excluded.confirmed_at
       WHERE excluded.confirmed_at > confirmed_at`,
      username,
      owner,
      confirmedAt,
    );
  }

  /** What stands for the owner in public URLs: their newest username, or else their id. */
  publicNameOf(owner: OwnerId): string {
    const row = this.db.get(
      'SELECT username FROM usernames WHERE owner = ? ORDER BY confirmed_at DESC, rowid DESC LIMIT 1',
      owner,
    );
    return row ? (row.username as string) : owner;
  }

  /** Whom a public URL means: the holder of this username, now or before, or the owner with this id. */
  ownerNamed(name: string): OwnerId {
    const row = this.db.get('SELECT owner FROM usernames WHERE username = ?', name.toLowerCase());
    return ownerId(row ? (row.owner as string) : name);
  }
}
