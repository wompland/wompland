import type { Database, Row } from '@wompland/sqlite';

import type { BuildFailure, PersonId, ReleaseId, Site, SiteName } from '../site.ts';

const NEEDS_COMMIT = `built_at = saved_at AND failed_at IS NULL AND uncommitted_by <> '[]'
  AND (sync_problem IS NULL OR sync_problem_at < saved_at)`;

/** Every site and what has become of its last save. */
export class Sites {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** False when another site has the name. */
  add({ name, owner, remote }: Pick<Site, 'name' | 'owner' | 'remote'>): boolean {
    const sql = 'INSERT INTO sites (name, owner, remote) VALUES (?, ?, ?) ON CONFLICT DO NOTHING';
    return this.#db.run(sql, name, owner, remote) === 1;
  }

  remove(name: SiteName): void {
    this.#db.run('DELETE FROM sites WHERE name = ?', name);
  }

  all(): Site[] {
    return this.#db.all('SELECT * FROM sites ORDER BY name').map(toSite);
  }

  of(owner: PersonId): Site[] {
    return this.#db.all('SELECT * FROM sites WHERE owner = ? ORDER BY name', owner).map(toSite);
  }

  get(name: SiteName): Site | undefined {
    return this.#first('SELECT * FROM sites WHERE name = ?', name);
  }

  /** Someone else's site is as if it were not there. */
  ownedBy(owner: PersonId, name: string): Site | undefined {
    return this.#first('SELECT * FROM sites WHERE owner = ? AND name = ?', owner, name);
  }

  nameOwner(owner: PersonId, name: string): void {
    this.#db.run(
      'UPDATE sites SET owner_name = ? WHERE owner = ? AND owner_name IS NOT ?',
      name,
      owner,
      name,
    );
  }

  nextToBuild(): Site | undefined {
    return this.#first('SELECT * FROM sites WHERE saved_at > built_at ORDER BY saved_at LIMIT 1');
  }

  nextToCommit(): Site | undefined {
    return this.#first(`SELECT * FROM sites WHERE ${NEEDS_COMMIT} ORDER BY saved_at LIMIT 1`);
  }

  /** The site as it is now, if it is still one that needs a commit. */
  ifNeedsCommit(name: SiteName): Site | undefined {
    return this.#first(`SELECT * FROM sites WHERE name = ? AND ${NEEDS_COMMIT}`, name);
  }

  /** Marks the site as needing a build. `author` is whose changes they are, if they need a commit. */
  markSaved(name: SiteName, author?: string): void {
    this.#db.transaction(() => {
      const site = this.get(name);
      if (site === undefined) return;
      const authors = new Set(site.uncommittedBy);
      if (author !== undefined) authors.add(author);
      this.#db.run(
        'UPDATE sites SET saved_at = ?, uncommitted_by = ? WHERE name = ?',
        Math.max(Date.now(), site.savedAt + 1),
        JSON.stringify([...authors]),
        name,
      );
    });
  }

  /** False when the person went back to an earlier release during the build. That one stays live. */
  buildWorked({ name, savedAt }: Site, release: ReleaseId): boolean {
    const changes = this.#db.run(
      `UPDATE sites SET built_at = ?, live_release = ?, took_ms = ?, failure_log = NULL,
         failed_at = NULL WHERE name = ? AND built_at < ?`,
      savedAt,
      release,
      Date.now() - savedAt,
      name,
      savedAt,
    );
    if (changes === 1) return true;
    // The files are good, so they still get their commit.
    this.#db.run('UPDATE sites SET failure_log = NULL, failed_at = NULL WHERE name = ?', name);
    return false;
  }

  buildFailed({ name, savedAt }: Site, log: string): void {
    this.#db.run(
      'UPDATE sites SET built_at = max(built_at, ?), failure_log = ?, failed_at = ? WHERE name = ?',
      savedAt,
      log,
      Date.now(),
      name,
    );
  }

  /** Counts as built, so that only a later save takes the place of the release. */
  goBackTo(name: SiteName, release: ReleaseId): void {
    const sql = 'UPDATE sites SET live_release = ?, built_at = saved_at WHERE name = ?';
    this.#db.run(sql, release, name);
  }

  /** `site` is as it was before the commit, so that who saved since is not forgotten. */
  committed({ name, savedAt }: Site): void {
    const sql = "UPDATE sites SET uncommitted_by = '[]' WHERE name = ? AND saved_at = ?";
    this.#db.run(sql, name, savedAt);
  }

  /** Stays until the site and its repository are looked at again. A save alone does not end it. */
  setSyncProblem(name: SiteName, problem: string | null): void {
    const sql = 'UPDATE sites SET sync_problem = ?, sync_problem_at = saved_at WHERE name = ?';
    this.#db.run(sql, problem, name);
  }

  #first(sql: string, ...params: string[]): Site | undefined {
    const row = this.#db.get(sql, ...params);
    return row === undefined ? undefined : toSite(row);
  }
}

function toSite(row: Row): Site {
  return {
    name: row.name as SiteName,
    owner: row.owner as PersonId,
    ownerName: (row.owner_name ?? undefined) as string | undefined,
    remote: row.remote as string,
    savedAt: row.saved_at as number,
    builtAt: row.built_at as number,
    liveRelease: (row.live_release ?? undefined) as ReleaseId | undefined,
    tookMs: (row.took_ms ?? undefined) as number | undefined,
    failure: toFailure(row),
    uncommittedBy: JSON.parse(row.uncommitted_by as string) as string[],
    syncProblem: (row.sync_problem ?? undefined) as string | undefined,
  };
}

function toFailure({ failed_at: at, failure_log: log }: Row): BuildFailure | undefined {
  return typeof at === 'number' ? { at, log: log as string } : undefined;
}
