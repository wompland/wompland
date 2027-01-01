/** Each runs once, in order. Add new ones to the end and never change one that has shipped. */
export const MIGRATIONS = [
  // A tag is no more than a name on pins, so one that no pin has does not exist.
  `
  CREATE TABLE pins (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    read_later INTEGER NOT NULL,
    private INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (owner, url)
  ) STRICT;
  CREATE INDEX pins_by_date ON pins (owner, private, created_at);

  CREATE TABLE pin_tags (
    pin_id TEXT NOT NULL REFERENCES pins (id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (pin_id, tag)
  ) STRICT, WITHOUT ROWID;
  `,
];
