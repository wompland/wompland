/** Each runs once, in order. Add new ones to the end and never change one that has shipped. */
export const MIGRATIONS = [
  `
  -- One row per site. src/site.ts says what each column means. Times are in milliseconds since 1970.
  CREATE TABLE sites (
    name TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    remote TEXT NOT NULL,
    saved_at INTEGER NOT NULL DEFAULT 0,
    built_at INTEGER NOT NULL DEFAULT 0,
    live_release TEXT,
    took_ms INTEGER,
    failure_log TEXT,
    failed_at INTEGER,
    -- JSON: names
    uncommitted_by TEXT NOT NULL DEFAULT '[]',
    sync_problem TEXT
  ) STRICT;
  CREATE INDEX sites_owner ON sites(owner);
  `,
  'ALTER TABLE sites ADD COLUMN owner_name TEXT',
  `
  CREATE TABLE domains (
    domain TEXT PRIMARY KEY,
    site TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
    -- The other addresses of the site lead to this one. At most one of a site has it.
    is_main INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX domains_site ON domains(site);
  `,
  `
  CREATE TABLE webhooks (
    site TEXT PRIMARY KEY REFERENCES sites(name) ON DELETE CASCADE,
    -- As it is, because a signature cannot be checked with a hash of it.
    secret TEXT NOT NULL,
    heard_at INTEGER
  ) STRICT;
  `,
  // The save after which the problem showed. A later one can have what repairs it.
  'ALTER TABLE sites ADD COLUMN sync_problem_at INTEGER NOT NULL DEFAULT 0',
];
