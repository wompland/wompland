import type { Database } from '@wompland/sqlite';

import type { SiteName } from '../site.ts';

export interface Webhook {
  /** What GitHub signs each delivery with. It is not in `Site`, so that nothing else can show it. */
  secret: string;
  /** When GitHub last called with this secret. */
  heardAt: Date | undefined;
}

/** The webhooks by which GitHub says that someone pushed. A site has at most one. */
export class Webhooks {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every site that has a webhook. */
  sites(): SiteName[] {
    return this.#db
      .all('SELECT site FROM webhooks ORDER BY site')
      .map((row) => row.site as SiteName);
  }

  of(site: string): Webhook | undefined {
    const row = this.#db.get('SELECT secret, heard_at FROM webhooks WHERE site = ?', site);
    if (row === undefined) return undefined;
    const { secret, heard_at: heardAt } = row;
    return {
      secret: secret as string,
      heardAt: typeof heardAt === 'number' ? new Date(heardAt) : undefined,
    };
  }

  /** Takes the place of the one that the site had. */
  set(site: SiteName, secret: string): void {
    this.#db.run('INSERT OR REPLACE INTO webhooks (site, secret) VALUES (?, ?)', site, secret);
  }

  heard(site: SiteName): void {
    this.#db.run('UPDATE webhooks SET heard_at = ? WHERE site = ?', Date.now(), site);
  }

  remove(site: SiteName): void {
    this.#db.run('DELETE FROM webhooks WHERE site = ?', site);
  }
}
