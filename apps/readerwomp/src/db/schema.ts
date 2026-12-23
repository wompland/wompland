/** Each runs once, in order. Add new ones to the end and never change one that has shipped. */
export const MIGRATIONS = [
  `
  -- A person's AuthWomp account id is the key of everything that is theirs.
  -- The refresh token is of no use without ReaderWomp's own key, which is not in here.
  CREATE TABLE connections (
    person TEXT PRIMARY KEY,
    refresh_token TEXT NOT NULL,
    scopes TEXT NOT NULL,
    connected_at TEXT NOT NULL
  ) STRICT;

  -- The OpmlWomp list each person reads. OpmlWomp keeps the list itself.
  CREATE TABLE linked_lists (
    person TEXT PRIMARY KEY,
    list_id TEXT NOT NULL,
    linked_at TEXT NOT NULL
  ) STRICT;
  `,
  `
  -- The river at RiverWomp that reads the linked list. Nothing is synced while it is empty.
  ALTER TABLE linked_lists ADD COLUMN river_id TEXT;

  -- How far each person's posts are synced, and what the two other womps last said. All times
  -- in this and the tables below are in milliseconds since 1970.
  CREATE TABLE syncs (
    person TEXT PRIMARY KEY,
    list_id TEXT NOT NULL,
    river_id TEXT NOT NULL,
    -- The last good answers, OpmlListContents and RiverFeeds, to go on with while one is away.
    list_json TEXT,
    river_json TEXT,
    cursor TEXT,
    -- Counts the times reading started without a cursor. See posts.seen_in_pass.
    pass INTEGER NOT NULL,
    is_whole_pass INTEGER NOT NULL,
    tried_at INTEGER,
    finished_at INTEGER,
    list_problem TEXT,
    list_failing_since INTEGER,
    river_problem TEXT,
    river_failing_since INTEGER
  ) STRICT;

  -- Every feed a person ever followed. A row is never deleted, so its number stays tied to the
  -- feed's addresses and is never used for another feed.
  CREATE TABLE feeds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    site_url TEXT,
    -- JSON: [{ "title", "includedFrom" }]
    folders TEXT NOT NULL,
    error TEXT,
    -- Null while only an included list has it.
    list_feed_id TEXT,
    -- Null while RiverWomp does not have it.
    river_feed_id INTEGER,
    -- When it left the list. Null while it is followed.
    left_at INTEGER,
    first_post_at INTEGER
  ) STRICT;
  CREATE INDEX feeds_person ON feeds(person);

  -- Every address a feed is or was known by.
  CREATE TABLE feed_addresses (
    person TEXT NOT NULL,
    url TEXT NOT NULL,
    feed_id INTEGER NOT NULL REFERENCES feeds(id),
    PRIMARY KEY (person, url)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX feed_addresses_feed ON feed_addresses(feed_id);

  CREATE TABLE posts (
    -- Apps know a post by this number for good, so it is never used again.
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person TEXT NOT NULL,
    feed_id INTEGER NOT NULL REFERENCES feeds(id),
    guid TEXT NOT NULL,
    -- Null once RiverWomp no longer offers the post.
    river_post_id INTEGER,
    -- The last pass that delivered it. After a whole pass, a post with an older one is gone there.
    seen_in_pass INTEGER NOT NULL,
    title TEXT,
    author TEXT,
    link TEXT,
    enclosure TEXT,
    published_at INTEGER NOT NULL,
    -- When ReaderWomp first had it. Later ids of a person never have an earlier one.
    received_at INTEGER NOT NULL,
    read_at INTEGER,
    starred_at INTEGER,
    UNIQUE (feed_id, guid)
  ) STRICT;
  CREATE INDEX posts_river ON posts(person, river_post_id);
  CREATE INDEX posts_ids ON posts(person, id, feed_id);
  CREATE INDEX posts_received ON posts(person, received_at);
  CREATE INDEX posts_published ON posts(person, published_at, id, feed_id);
  CREATE INDEX posts_feed_published ON posts(feed_id, published_at);
  CREATE INDEX unread_ids ON posts(person, id, feed_id) WHERE read_at IS NULL;
  CREATE INDEX unread_published ON posts(person, published_at, id, feed_id) WHERE read_at IS NULL;
  CREATE INDEX unread_feed_published ON posts(feed_id, published_at) WHERE read_at IS NULL;
  CREATE INDEX starred_published ON posts(person, published_at) WHERE starred_at IS NOT NULL;
  CREATE INDEX posts_done ON posts(person, read_at)
    WHERE read_at IS NOT NULL AND starred_at IS NULL AND river_post_id IS NULL;

  -- Apart from posts, because SQLite writes a whole row again to mark it read.
  CREATE TABLE post_contents (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    html TEXT NOT NULL
  ) STRICT;

  -- Read posts that were deleted. RiverWomp can meet one again and offer it as new.
  CREATE TABLE forgotten_posts (
    feed_id INTEGER NOT NULL REFERENCES feeds(id),
    guid TEXT NOT NULL,
    PRIMARY KEY (feed_id, guid)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- Whether ReaderWomp made the river and may remove it. One that a person had before is theirs.
  ALTER TABLE linked_lists ADD COLUMN is_river_ours INTEGER NOT NULL DEFAULT 0;
  -- When RiverWomp was asked to follow the list, in milliseconds since 1970.
  ALTER TABLE linked_lists ADD COLUMN followed_at INTEGER;
  `,
  `
  -- What a person's apps sign in with. The hashes let nobody in: each is of a random secret that is
  -- too long to guess. Times are in milliseconds since 1970.
  CREATE TABLE app_passwords (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person TEXT NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL UNIQUE,
    -- Of the token that an app gets for the password.
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  ) STRICT;
  CREATE INDEX app_passwords_person ON app_passwords(person);

  -- When AuthWomp first refused the person's connection. Null once it accepts it again. A failure
  -- that says nothing about that, such as AuthWomp being away, leaves it as it is.
  ALTER TABLE syncs ADD COLUMN refused_at INTEGER;
  `,
];
