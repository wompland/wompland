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
];
