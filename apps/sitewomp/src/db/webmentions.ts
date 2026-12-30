import type { Database, Row } from '@wompland/sqlite';

import type { SiteName } from '../site.ts';
import type { Webmention, WebmentionKind } from '../webmentions/webmention.ts';

/** A webmention that was sent. Nobody has looked yet whether it is true. */
export interface WebmentionCheck {
  site: SiteName;
  source: string;
  target: string;
  dueAt: number;
  /** How often its source could not be read. */
  tries: number;
}

export type Decision = 'waiting' | 'rejected';

/** The webmentions of each site that are not on its pages: sent, waiting for a person, or rejected. */
export class WebmentionInbox {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  isOpen(site: SiteName): boolean {
    return this.#db.get('SELECT 1 FROM webmention_sites WHERE site = ?', site) !== undefined;
  }

  /** `endpoint` is what the pages of the site name from now on. */
  open(site: SiteName, endpoint: string): void {
    const sql = `INSERT INTO webmention_sites (site, endpoint) VALUES (?, ?)
      ON CONFLICT DO UPDATE SET endpoint = excluded.endpoint`;
    this.#db.run(sql, site, endpoint);
  }

  endpointOf(site: SiteName): string | undefined {
    const row = this.#db.get('SELECT endpoint FROM webmention_sites WHERE site = ?', site);
    return row?.endpoint as string | undefined;
  }

  /** What waits for a person stays. */
  close(site: SiteName): void {
    this.#db.transaction(() => {
      this.#db.run('DELETE FROM webmention_sites WHERE site = ?', site);
      this.#db.run('DELETE FROM webmention_checks WHERE site = ?', site);
    });
  }

  /** The sources that nobody has looked at yet. */
  newSources(site: SiteName): string[] {
    return this.#db
      .all('SELECT source FROM webmention_checks WHERE site = ? AND tries = 0', site)
      .map(({ source }) => source as string);
  }

  /** How many sources could not be read and are to be looked at again. */
  countRetries(site: SiteName): number {
    const sql = 'SELECT count(*) AS count FROM webmention_checks WHERE site = ? AND tries > 0';
    return Number(this.#db.get(sql, site)?.count);
  }

  /** One that is sent again is looked at again. */
  addCheck(site: SiteName, source: string, target: string): void {
    this.#db.run(
      `INSERT INTO webmention_checks (site, source, target, due_at) VALUES (?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET due_at = excluded.due_at, tries = 0`,
      site,
      source,
      target,
      Date.now(),
    );
  }

  sitesWithChecksDue(): SiteName[] {
    return this.#db
      .all('SELECT DISTINCT site FROM webmention_checks WHERE due_at <= ?', Date.now())
      .map(({ site }) => site as SiteName);
  }

  nextCheck(site: SiteName): WebmentionCheck | undefined {
    const row = this.#db.get(
      'SELECT * FROM webmention_checks WHERE site = ? AND due_at <= ? ORDER BY due_at LIMIT 1',
      site,
      Date.now(),
    );
    if (row === undefined) return undefined;
    return {
      site: row.site as SiteName,
      source: row.source as string,
      target: row.target as string,
      dueAt: row.due_at as number,
      tries: row.tries as number,
    };
  }

  /** Leaves one that was sent again in the meantime. */
  endCheck({ site, source, target, dueAt }: WebmentionCheck): void {
    const sql =
      'DELETE FROM webmention_checks WHERE site = ? AND source = ? AND target = ? AND due_at = ?';
    this.#db.run(sql, site, source, target, dueAt);
  }

  /** Leaves one that was sent again in the meantime. */
  delayCheck({ site, source, target, dueAt }: WebmentionCheck, ms: number, tries: number): void {
    this.#db.run(
      `UPDATE webmention_checks SET due_at = ?, tries = ?
         WHERE site = ? AND source = ? AND target = ? AND due_at = ?`,
      Date.now() + ms,
      tries,
      site,
      source,
      target,
      dueAt,
    );
  }

  /** From new to old. */
  list(site: SiteName, decision: Decision): Webmention[] {
    const sql = `SELECT * FROM webmentions WHERE site = ? AND is_rejected = ?
      ORDER BY submitted DESC, id`;
    return this.#db.all(sql, site, flagOf(decision)).map(toWebmention);
  }

  count(site: SiteName, decision: Decision): number {
    const sql = 'SELECT count(*) AS count FROM webmentions WHERE site = ? AND is_rejected = ?';
    return Number(this.#db.get(sql, site, flagOf(decision))?.count);
  }

  get(site: SiteName, id: string): Webmention | undefined {
    const row = this.#db.get('SELECT * FROM webmentions WHERE site = ? AND id = ?', site, id);
    return row === undefined ? undefined : toWebmention(row);
  }

  /** Takes the place of what the same page said before. A person's no stays one. */
  addWaiting(site: SiteName, webmention: Webmention): void {
    this.#put(site, webmention, 'waiting', 'WHERE is_rejected = 0');
  }

  addRejected(site: SiteName, webmention: Webmention): void {
    this.#put(site, webmention, 'rejected');
  }

  #put(site: SiteName, webmention: Webmention, decision: Decision, unless = ''): void {
    const { id, source, permalink, kind, author, text, submitted } = webmention;
    this.#db.run(
      `INSERT INTO webmentions (site, id, source, permalink, kind, author_name, author_url, text,
         submitted, is_rejected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET kind = excluded.kind, author_name = excluded.author_name,
           author_url = excluded.author_url, text = excluded.text,
           submitted = excluded.submitted, is_rejected = excluded.is_rejected ${unless}`,
      site,
      id,
      source,
      permalink,
      kind,
      author.name,
      author.url,
      text,
      submitted,
      flagOf(decision),
    );
  }

  remove(site: SiteName, id: string): void {
    this.#db.run('DELETE FROM webmentions WHERE site = ? AND id = ?', site, id);
  }

  /** For a page that says nothing any more. A person's no stays, for when it says it again. */
  removeWaiting(site: SiteName, id: string): void {
    const sql = 'DELETE FROM webmentions WHERE site = ? AND id = ? AND is_rejected = 0';
    this.#db.run(sql, site, id);
  }

  blockedDomains(site: SiteName): string[] {
    return this.#db
      .all('SELECT domain FROM webmention_blocks WHERE site = ? ORDER BY domain', site)
      .map(({ domain }) => domain as string);
  }

  block(site: SiteName, domain: string): void {
    const sql = 'INSERT INTO webmention_blocks (site, domain) VALUES (?, ?) ON CONFLICT DO NOTHING';
    this.#db.run(sql, site, domain);
  }

  unblock(site: SiteName, domain: string): void {
    this.#db.run('DELETE FROM webmention_blocks WHERE site = ? AND domain = ?', site, domain);
  }
}

const flagOf = (decision: Decision) => (decision === 'rejected' ? 1 : 0);

export const toWebmention = (row: Row): Webmention => ({
  id: row.id as string,
  source: row.source as string,
  permalink: row.permalink as string,
  kind: row.kind as WebmentionKind,
  author: { name: row.author_name as string, url: row.author_url as string },
  text: row.text as string,
  submitted: row.submitted as string,
});
