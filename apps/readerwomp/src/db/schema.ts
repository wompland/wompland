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
];
