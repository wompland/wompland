import type { WompScope } from '@wompland/domain';
import type { Connection } from '../../core/connection.ts';
import type { ClientId, UserId } from '../../core/ids.ts';
import { hashToken, randomToken } from '../../core/ids.ts';
import type { Database } from './database.ts';
import { connectionRowSchema } from './rows.ts';

export interface ConnectionDraft {
  userId: UserId;
  clientId: ClientId;
  wompScopes: WompScope[];
  /** The code it came from. Using that code again ends the connection. */
  codeHash: string;
}

/** The apps people have connected, one row for each person and app. Only hashes of refresh tokens are stored. */
export class ConnectionStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Connects the app and returns its refresh token. An earlier connection to it is replaced, with its token. */
  connect(draft: ConnectionDraft): string {
    const token = randomToken();
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO connections (user_id, client_id, womp_scopes, token_hash, code_hash,
           connected_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        draft.userId,
        draft.clientId,
        JSON.stringify(draft.wompScopes),
        hashToken(token),
        draft.codeHash,
        this.#db.timestamp(),
      );
    return token;
  }

  findByToken(token: string): Connection | undefined {
    const row = this.#db
      .prepare('SELECT * FROM connections WHERE token_hash = ?')
      .get(hashToken(token));
    return row === undefined ? undefined : connectionRowSchema.parse(row);
  }

  /** Every app the person has connected, the newest first. */
  listFor(userId: UserId): Connection[] {
    return this.#db
      .prepare('SELECT * FROM connections WHERE user_id = ? ORDER BY connected_at DESC')
      .all(userId)
      .map((row) => connectionRowSchema.parse(row));
  }

  recordUse({ userId, clientId }: Connection): void {
    this.#db
      .prepare('UPDATE connections SET last_used_at = ? WHERE user_id = ? AND client_id = ?')
      .run(this.#db.timestamp(), userId, clientId);
  }

  disconnect(userId: UserId, clientId: string): void {
    this.#db
      .prepare('DELETE FROM connections WHERE user_id = ? AND client_id = ?')
      .run(userId, clientId);
  }

  disconnectAllFor(userId: UserId): void {
    this.#db.prepare('DELETE FROM connections WHERE user_id = ?').run(userId);
  }
}
