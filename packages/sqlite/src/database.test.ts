import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Database } from './database.ts';

const LISTS = 'CREATE TABLE lists (title TEXT) STRICT';

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wompland-sqlite-'));
  path = join(dir, 'womp.db');
});
afterEach(() => rmSync(dir, { recursive: true }));

const titlesIn = (db: Database) => db.all('SELECT title FROM lists').map(({ title }) => title);

/** Opens the file with these migrations, does `work` and closes it again. */
function withDatabase<T>(migrations: string[], work: (db: Database) => T): T {
  const db = new Database(path, { migrations });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

describe('migrations', () => {
  it('run once each, also when the file is opened again with more of them', () => {
    const first = "INSERT INTO lists VALUES ('first')";
    const second = "INSERT INTO lists VALUES ('second')";
    withDatabase([LISTS, first], () => {});
    assert.deepEqual(withDatabase([LISTS, first, second], titlesIn), ['first', 'second']);
  });

  it('leave nothing of one that fails, so that it can run again', () => {
    const broken = "INSERT INTO lists VALUES ('half'); INSERT INTO nowhere VALUES (1)";
    assert.throws(() => new Database(path, { migrations: [LISTS, broken] }), /nowhere/);
    assert.deepEqual(withDatabase([LISTS], titlesIn), []);
  });

  it('can call the text functions, which leave a value that is not text alone', () => {
    const db = new Database(path, {
      migrations: [LISTS, "INSERT INTO lists VALUES (loud('a')), (loud(NULL))"],
      textFunctions: { loud: (text) => text.toUpperCase() },
    });
    assert.deepEqual(titlesIn(db), ['A', null]);
    db.close();
  });
});

describe('a transaction', () => {
  it('undoes everything when its work throws, with what a joined one did', () => {
    withDatabase([LISTS], (db) => {
      const work = () =>
        db.transaction(() => {
          db.transaction(() => db.run("INSERT INTO lists VALUES ('joined')"));
          throw new Error('stop');
        });
      assert.throws(work, /stop/);
      assert.deepEqual(titlesIn(db), []);
    });
  });
});

describe('a database that is only read', () => {
  it('shows what another connection wrote, and refuses writes', () => {
    withDatabase([LISTS], (writer) => {
      const reader = new Database(path, { readOnly: true });
      writer.run("INSERT INTO lists VALUES ('new')");
      assert.deepEqual(titlesIn(reader), ['new']);
      assert.throws(() => reader.run('DELETE FROM lists'), /readonly/);
      reader.close();
    });
  });
});
