/** Each runs once, in order. Add new ones to the end and never change one that has shipped. */
export const MIGRATIONS = [
  `
  CREATE TABLE lists (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (owner, slug)
  ) STRICT;

  CREATE TABLE subscriptions (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
    feed_url TEXT NOT NULL,
    title TEXT NOT NULL,
    site_url TEXT,
    UNIQUE (list_id, feed_url)
  ) STRICT;

  CREATE TABLE usernames (
    username TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX usernames_by_owner ON usernames (owner);
  `,
  `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    UNIQUE (list_id, title)
  ) STRICT;

  CREATE TABLE includes (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    UNIQUE (list_id, url)
  ) STRICT;

  ALTER TABLE subscriptions ADD COLUMN folder_id TEXT REFERENCES folders (id) ON DELETE SET NULL;
  ALTER TABLE subscriptions ADD COLUMN description TEXT;
  CREATE INDEX subscriptions_by_folder ON subscriptions (folder_id);
  `,
];
