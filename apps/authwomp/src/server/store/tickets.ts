import type { SQLOutputValue } from 'node:sqlite';
import type { UserId } from '../../core/ids.ts';
import { hashToken, randomToken } from '../../core/ids.ts';
import type { Database } from './database.ts';

const MINUTE = 60_000;

export type TicketKind = 'oauth' | 'email' | 'passkey-register' | 'passkey-signin';
export const TICKET_LIFETIME_MS: Record<TicketKind, number> = {
  oauth: 10 * MINUTE,
  email: 15 * MINUTE,
  'passkey-register': 10 * MINUTE,
  'passkey-signin': 10 * MINUTE,
};

/** One-time tickets that carry a sign-in from one request to the next. */
export class TicketStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Stores one-time `data` and returns the ticket id that redeems it. */
  create(kind: TicketKind, data: unknown): string {
    this.#db.deleteExpired();
    const id = randomToken();
    this.#db
      .prepare('INSERT INTO tickets (id_hash, kind, data, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(id), kind, JSON.stringify(data), this.#db.now() + TICKET_LIFETIME_MS[kind]);
    return id;
  }

  /** Reads a ticket without redeeming it. Undefined when it is unknown, expired, used, or of another kind. */
  find(kind: TicketKind, id: string): unknown {
    return this.#ticketData(
      kind,
      this.#db
        .prepare('SELECT kind, data, expires_at FROM tickets WHERE id_hash = ?')
        .get(hashToken(id)),
    );
  }

  /** Redeems a ticket once. Undefined when it is unknown, expired, used, or of another kind. */
  take(kind: TicketKind, id: string): unknown {
    return this.#ticketData(
      kind,
      this.#db
        .prepare('DELETE FROM tickets WHERE id_hash = ? RETURNING kind, data, expires_at')
        .get(hashToken(id)),
    );
  }

  /** Deletes the tickets of sign-ins the user was adding to their account, and their passkey requests. */
  deleteFor(userId: UserId): void {
    this.#db
      .prepare(
        `DELETE FROM tickets
         WHERE json_extract(data, '$.userId') = ? OR json_extract(data, '$.linkingUserId') = ?`,
      )
      .run(userId, userId);
  }

  #ticketData(kind: TicketKind, row: Record<string, SQLOutputValue> | undefined): unknown {
    if (row === undefined) return undefined;
    if (row['kind'] !== kind || Number(row['expires_at']) <= this.#db.now()) return undefined;
    return JSON.parse(String(row['data']));
  }
}
