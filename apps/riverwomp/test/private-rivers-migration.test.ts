import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { ConflictError } from '../src/errors.ts';
import { withoutPrivateRivers } from './support/older-schema.ts';
import { ada, draft } from './support/private-river.ts';

const LIST = 'https://lists.example/list.opml';

let dir: string;
let path: string;
let store: Store;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-private-migration-'));
  path = join(dir, 'river.db');
  store = openStore(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** What an older version does to the database between two runs of this one. */
function meanwhile(work: (db: DatabaseSync) => void): void {
  store.close();
  const db = new DatabaseSync(path);
  work(db);
  db.close();
  store = openStore(path);
}

it('keeps every river of an existing database, public and made by its owner', () => {
  const { id } = store.rivers.create(ada, draft('news', LIST));
  const before = store.rivers.getOwned(ada, id);
  meanwhile(withoutPrivateRivers);
  expect(store.rivers.listFor(ada)).toEqual([before]);
  expect(before).toMatchObject({ isPrivate: false, madeBy: null });
});

it('hides a private river from an older version, and has it back whole', () => {
  const { id } = store.rivers.create(ada, draft('news', LIST, true), 'reader');
  const before = store.rivers.getOwned(ada, id);
  meanwhile((db) => expect(db.prepare('SELECT * FROM rivers').all()).toEqual([]));
  expect(store.rivers.listFor(ada)).toEqual([before]);
});

it('gives the address to a public river that an older version made there', () => {
  const hidden = store.rivers.create(ada, draft('news', LIST, true));
  meanwhile((db) => {
    db.prepare(
      `INSERT INTO rivers (id, owner, slug, opml_url, created_at) VALUES ('open', ?, 'news', ?, '')`,
    ).run(ada, LIST);
  });
  expect(store.rivers.findBySlug(ada, 'news')?.id).toBe('open');
  expect(store.rivers.listFor(ada)).toHaveLength(2);

  const river = store.rivers.getOwned(ada, hidden.id);
  store.rivers.update(ada, river.id, { ...river, title: 'Still editable' });
  expect(() => store.rivers.update(ada, river.id, { ...river, isPrivate: false })).toThrow(
    ConflictError,
  );
  store.rivers.update(ada, river.id, { ...river, slug: 'mine', isPrivate: false });
  expect(store.rivers.findBySlug(ada, 'mine')?.id).toBe(hidden.id);
});
