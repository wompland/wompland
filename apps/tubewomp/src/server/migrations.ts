/**
 * Each runs once, in order. Add new ones to the end and never change one that has shipped.
 *
 * The first skips what is there, because TubeWomp made these tables before it numbered its
 * migrations. `updateUnnumberedDatabase` gives those older tables the same columns.
 */
export const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS pipes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    blocks TEXT NOT NULL,
    edges TEXT NOT NULL,
    triggers TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT 'local'
  );
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    pipe_id TEXT NOT NULL,
    cause TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    pipe_fingerprint TEXT,
    block_definitions TEXT,
    blocks TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS runs_by_pipe ON runs (pipe_id, started_at);
  CREATE TABLE IF NOT EXISTS published (
    pipe_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    content_type TEXT NOT NULL,
    body TEXT NOT NULL,
    run_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pipe_id, slug)
  );
  CREATE TABLE IF NOT EXISTS http_cache (
    url TEXT PRIMARY KEY,
    final_url TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    content_type TEXT,
    body TEXT NOT NULL,
    stored_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE IF NOT EXISTS usernames (
    username TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS usernames_by_owner ON usernames (owner, confirmed_at);
  CREATE TABLE IF NOT EXISTS discovered_feeds (
    site_url TEXT PRIMARY KEY,
    subscription TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS broken_feeds (feed_url TEXT PRIMARY KEY);
  `,
];
