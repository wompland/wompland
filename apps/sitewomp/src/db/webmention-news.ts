import type { Database } from '@wompland/sqlite';

import type { SiteName } from '../site.ts';
import { versionOf, type Webmention } from '../webmentions/webmention.ts';
import { toWebmention } from './webmentions.ts';

/** How long the owner of a site hears nothing more after an email. */
const PAUSE_MS = 60 * 60_000;

export interface MailState {
  isOn: boolean;
  /** Why the last email was not sent. Undefined when it was. */
  problem: string | undefined;
}

/** What waits for the owner of a site and was not in an email yet, for owners who want emails. */
export class WebmentionNews {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** A problem counts only as long as something is still to be sent. */
  stateOf(site: SiteName): MailState {
    const sql = 'SELECT is_mailed, mail_problem FROM webmention_sites WHERE site = ?';
    const row = this.#db.get(sql, site);
    const problem = (row?.mail_problem ?? undefined) as string | undefined;
    const isStuck = problem !== undefined && this.#untold(site).length > 0;
    return { isOn: row?.is_mailed === 1, problem: isStuck ? problem : undefined };
  }

  /** What waits already is no news, because the owner turns this on where they see it. */
  turnOn(site: SiteName): void {
    this.#db.transaction(() => {
      const sql = `UPDATE webmention_sites SET is_mailed = 1, mail_problem = NULL
        WHERE site = ? AND is_mailed = 0`;
      const wasOff = this.#db.run(sql, site) === 1;
      if (wasOff) this.markTold(site, this.#untold(site));
    });
  }

  turnOff(site: SiteName): void {
    this.#db.run('UPDATE webmention_sites SET is_mailed = 0 WHERE site = ?', site);
  }

  sitesDue(): SiteName[] {
    return this.#db
      .all('SELECT site FROM webmention_sites WHERE is_mailed = 1 AND mail_due_at <= ?', Date.now())
      .map(({ site }) => site as SiteName);
  }

  /** What to put in an email now, from new to old. Nothing more is due until the pause is over. */
  take(site: SiteName): Webmention[] {
    if (!this.sitesDue().includes(site)) return [];
    const news = this.#untold(site);
    if (news.length > 0) this.pause(site, PAUSE_MS);
    return news;
  }

  /** Only once the owner heard of them. One that changed meanwhile stays news. */
  markTold(site: SiteName, webmentions: Webmention[]): void {
    const sql = 'UPDATE webmentions SET told_version = ? WHERE site = ? AND id = ?';
    for (const webmention of webmentions) {
      this.#db.run(sql, versionOf(webmention), site, webmention.id);
    }
  }

  pause(site: SiteName, ms: number): void {
    const sql = 'UPDATE webmention_sites SET mail_due_at = ? WHERE site = ?';
    this.#db.run(sql, Date.now() + ms, site);
  }

  setProblem(site: SiteName, problem: string | null): void {
    this.#db.run('UPDATE webmention_sites SET mail_problem = ? WHERE site = ?', problem, site);
  }

  #untold(site: SiteName): Webmention[] {
    const sql = `SELECT * FROM webmentions WHERE site = ? AND is_rejected = 0
      ORDER BY submitted DESC, id`;
    return this.#db
      .all(sql, site)
      .filter((row) => row.told_version !== versionOf(toWebmention(row)))
      .map(toWebmention);
  }
}
