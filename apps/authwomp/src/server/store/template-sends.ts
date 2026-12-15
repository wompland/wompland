import type { TemplateKey } from '../../core/email-template.ts';
import type { UserId } from '../../core/ids.ts';
import type { Database } from './database.ts';

/** How far back template sends are counted. */
export const TEMPLATE_SEND_MEMORY_MS = 60 * 60_000;

/** One person's sends of one template. */
export interface TemplateSender {
  userId: UserId;
  key: TemplateKey;
}

/** The template emails each person sent lately, for the limits on them. */
export class TemplateSendStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Counts a send toward the limits and returns its id, for forget if the send fails. */
  record(sender: TemplateSender): number {
    this.#db.deleteExpired();
    const now = this.#db.now();
    const { lastInsertRowid } = this.#db
      .prepare(
        'INSERT INTO template_sends (user_id, template_key, sent_at, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(sender.userId, sender.key, now, now + TEMPLATE_SEND_MEMORY_MS);
    return Number(lastInsertRowid);
  }

  forget(id: number): void {
    this.#db.prepare('DELETE FROM template_sends WHERE rowid = ?').run(id);
  }

  forgetAllFor(userId: UserId): void {
    this.#db.prepare('DELETE FROM template_sends WHERE user_id = ?').run(userId);
  }

  /** When this person sent this template in the last `withinMs`, oldest first, in milliseconds since the epoch. */
  sentWithin(sender: TemplateSender, withinMs: number): number[] {
    return this.#db
      .prepare(
        `SELECT sent_at FROM template_sends
         WHERE user_id = ? AND template_key = ? AND sent_at > ? ORDER BY sent_at`,
      )
      .all(sender.userId, sender.key, this.#db.now() - withinMs)
      .map((row) => Number(row['sent_at']));
  }
}
