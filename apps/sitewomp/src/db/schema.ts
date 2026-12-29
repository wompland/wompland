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
  `
  -- The sites that take webmentions.
  CREATE TABLE webmention_sites (
    site TEXT PRIMARY KEY REFERENCES sites(name) ON DELETE CASCADE,
    -- What SiteWomp wrote into the settings of the site.
    endpoint TEXT NOT NULL
  ) STRICT;
  -- What was sent, until SiteWomp has read the source.
  CREATE TABLE webmention_checks (
    site TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (site, source, target)
  ) STRICT;
  CREATE INDEX webmention_checks_due ON webmention_checks(due_at);
  -- What waits for a person, and what they rejected. What they approved is in the files of the site.
  CREATE TABLE webmentions (
    site TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
    id TEXT NOT NULL,
    source TEXT NOT NULL,
    permalink TEXT NOT NULL,
    kind TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_url TEXT NOT NULL,
    text TEXT NOT NULL,
    submitted TEXT NOT NULL,
    is_rejected INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (site, id)
  ) STRICT;
  CREATE TABLE webmention_blocks (
    site TEXT NOT NULL REFERENCES sites(name) ON DELETE CASCADE,
    domain TEXT NOT NULL,
    PRIMARY KEY (site, domain)
  ) STRICT;
  `,
  `
  -- Whether the owner gets emails about what waits, and from when the next one may go.
  ALTER TABLE webmention_sites ADD COLUMN is_mailed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE webmention_sites ADD COLUMN mail_due_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE webmention_sites ADD COLUMN mail_problem TEXT;
  -- What it said when the owner last heard of it.
  ALTER TABLE webmentions ADD COLUMN told_version TEXT;
  `,
];
