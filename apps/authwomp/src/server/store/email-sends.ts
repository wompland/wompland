import type { Database } from './database.ts';

/** How far back email sends are counted. */
export const EMAIL_SEND_MEMORY_MS = 60 * 60_000;

/** The email links sent lately, for the limits on them. */
export class EmailSendStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Counts a send toward the limits and returns its id, for forget if the send fails. */
  record(send: { email: string; ip: string }): number {
    this.#db.deleteExpired();
    const now = this.#db.now();
    const { lastInsertRowid } = this.#db
      .prepare('INSERT INTO email_sends (email, ip, sent_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(send.email, send.ip, now, now + EMAIL_SEND_MEMORY_MS);
    return Number(lastInsertRowid);
  }

  forget(id: number): void {
    this.#db.prepare('DELETE FROM email_sends WHERE rowid = ?').run(id);
  }

  /** How many email links went to this address, or were asked for from this IP, in the last `withinMs`. */
  count(by: { email: string } | { ip: string }, withinMs: number): number {
    const [column, value] = 'email' in by ? ['email', by.email] : ['ip', by.ip];
    const row = this.#db
      .prepare(`SELECT COUNT(*) AS count FROM email_sends WHERE ${column} = ? AND sent_at > ?`)
      .get(value, this.#db.now() - withinMs);
    return Number(row?.['count']);
  }
}
