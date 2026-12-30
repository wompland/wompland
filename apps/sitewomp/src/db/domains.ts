import type { Database } from '@wompland/sqlite';

import type { Domain } from '../domain.ts';
import type { SiteName } from '../site.ts';

export interface SiteDomain {
  domain: Domain;
  isMain: boolean;
}

/** The domains of sites, besides the address that each site always has. */
export class Domains {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** False when a site has the domain already. */
  add(site: SiteName, domain: Domain): boolean {
    const sql = 'INSERT INTO domains (domain, site) VALUES (?, ?) ON CONFLICT DO NOTHING';
    return this.#db.run(sql, domain, site) === 1;
  }

  remove(site: SiteName, domain: string): void {
    this.#db.run('DELETE FROM domains WHERE site = ? AND domain = ?', site, domain);
  }

  of(site: SiteName): SiteDomain[] {
    return this.#db
      .all('SELECT domain, is_main FROM domains WHERE site = ? ORDER BY domain', site)
      .map((row) => ({ domain: row.domain as Domain, isMain: row.is_main === 1 }));
  }

  siteAt(host: string): SiteName | undefined {
    return this.#db.get('SELECT site FROM domains WHERE domain = ?', host)?.site as
      SiteName | undefined;
  }

  /** Undefined when the main address of the site is the one that it always has. */
  mainOf(site: SiteName): Domain | undefined {
    const sql = 'SELECT domain FROM domains WHERE site = ? AND is_main = 1';
    return this.#db.get(sql, site)?.domain as Domain | undefined;
  }

  /** Makes `domain` the main one. When the site has no such domain, none is. */
  setMain(site: SiteName, domain: string): void {
    this.#db.run('UPDATE domains SET is_main = (domain = ?) WHERE site = ?', domain, site);
  }
}
