import type { Database, Row } from '@wompland/sqlite';

import { storedError } from '../parse/limits.ts';
import type { IsoDate, Subscription } from '../types.ts';
import { nullableString } from './database.ts';

export class SubscriptionRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  get(resourceUrl: string): Subscription | undefined {
    const row = this.db.get('SELECT * FROM subscriptions WHERE resource_url = ?', resourceUrl);
    return row && toSubscription(row);
  }

  all(): Subscription[] {
    return this.db.all('SELECT * FROM subscriptions ORDER BY resource_url').map(toSubscription);
  }

  put(sub: Subscription): void {
    this.db.run(
      `INSERT INTO subscriptions
         (resource_url, protocol, endpoint, topic, secret, when_confirmed, expires_at,
          last_attempt_at, last_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (resource_url) DO UPDATE SET protocol = excluded.protocol,
         endpoint = excluded.endpoint, topic = excluded.topic, secret = excluded.secret,
         when_confirmed = excluded.when_confirmed, expires_at = excluded.expires_at,
         last_attempt_at = excluded.last_attempt_at, last_error = excluded.last_error`,
      sub.resourceUrl,
      sub.protocol,
      sub.endpoint,
      sub.topic,
      sub.secret,
      sub.whenConfirmed,
      sub.expiresAt,
      sub.lastAttemptAt,
      sub.lastError === null ? null : storedError(sub.lastError),
    );
  }

  delete(resourceUrl: string): void {
    this.db.run('DELETE FROM subscriptions WHERE resource_url = ?', resourceUrl);
  }

  /** True when the resource has a confirmed registration that hasn't expired. */
  isLive(resourceUrl: string, now: IsoDate): boolean {
    const row = this.db.get(
      `SELECT 1 FROM subscriptions WHERE resource_url = ? AND when_confirmed IS NOT NULL
       AND (expires_at IS NULL OR expires_at > ?)`,
      resourceUrl,
      now,
    );
    return row !== undefined;
  }

  /** Whether a river, public or private, still uses this list or feed. */
  isFollowed(resourceUrl: string): boolean {
    const row = this.db.get(
      `SELECT 1 FROM lists WHERE opml_url = ?
       UNION ALL SELECT 1 FROM list_feeds WHERE feed_url = ? LIMIT 1`,
      resourceUrl,
      resourceUrl,
    );
    return row !== undefined;
  }

  /** Removes registrations for lists and feeds River no longer tracks. */
  deleteOrphans(): number {
    return this.db.run(
      `DELETE FROM subscriptions WHERE resource_url NOT IN (SELECT feed_url FROM feeds)
       AND resource_url NOT IN (SELECT opml_url FROM lists)`,
    );
  }
}

function toSubscription(r: Row): Subscription {
  return {
    resourceUrl: r.resource_url as string,
    protocol: r.protocol as Subscription['protocol'],
    endpoint: r.endpoint as string,
    topic: r.topic as string,
    secret: r.secret as string,
    whenConfirmed: nullableString(r.when_confirmed),
    expiresAt: nullableString(r.expires_at),
    lastAttemptAt: nullableString(r.last_attempt_at),
    lastError: nullableString(r.last_error),
  };
}
