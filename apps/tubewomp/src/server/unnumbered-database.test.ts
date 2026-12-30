import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Run } from '../core/run.ts';
import { MIGRATIONS } from './migrations.ts';
import { LOCAL_OWNER, Store } from './store.ts';

/** The tables that TubeWomp 1.0.0 made. */
const FIRST_RELEASE = `
  CREATE TABLE pipes (id TEXT PRIMARY KEY, name TEXT NOT NULL, blocks TEXT NOT NULL,
    edges TEXT NOT NULL, triggers TEXT NOT NULL);
  CREATE TABLE runs (id TEXT PRIMARY KEY, pipe_id TEXT NOT NULL, cause TEXT NOT NULL,
    status TEXT NOT NULL, started_at TEXT, finished_at TEXT, error TEXT, pipe_fingerprint TEXT,
    blocks TEXT NOT NULL);
  CREATE INDEX runs_by_pipe ON runs (pipe_id, started_at);
  CREATE TABLE published (slug TEXT PRIMARY KEY, pipe_id TEXT NOT NULL,
    content_type TEXT NOT NULL, body TEXT NOT NULL, run_id TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE http_cache (url TEXT PRIMARY KEY, final_url TEXT NOT NULL, etag TEXT,
    last_modified TEXT, content_type TEXT, body TEXT NOT NULL, stored_at TEXT NOT NULL);
`;
/** The tables of the last release without numbered migrations are those that the first one makes. */
const LAST_UNNUMBERED = String(MIGRATIONS[0]);

const ROWS = `
  INSERT INTO pipes (id, name, blocks, edges, triggers) VALUES ('p1', 'Old pipe', '[]', '[]', '[]');
  INSERT INTO runs (id, pipe_id, cause, status, blocks) VALUES ('r1', 'p1', 'manual', 'succeeded', '{}');
  INSERT INTO published (slug, pipe_id, content_type, body, run_id, updated_at)
    VALUES ('feed', 'p1', 'text/plain', 'hello', 'r1', '2026-12-10');
  INSERT INTO http_cache (url, final_url, body, stored_at)
    VALUES ('https://a.example/', 'https://a.example/', 'page', '2026-12-10');
`;
const NEW_RUN: Run = {
  id: 'r2',
  pipeId: 'p1',
  cause: 'manual',
  status: 'succeeded',
  startedAt: '2026-12-30',
  blockDefinitions: { s: 'definition' },
  blocks: {},
};

let folder: string;
let path: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'tubewomp-'));
  path = join(folder, 'tubewomp.db');
});
afterEach(() => rmSync(folder, { recursive: true }));

function makeDatabase(sql: string): void {
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
}

function withStore(work: (store: Store) => void): void {
  const store = new Store(path);
  try {
    work(store);
  } finally {
    store.close();
  }
}

function assertKeepsItsRows(store: Store): void {
  assert.deepEqual(
    store.listPipes(LOCAL_OWNER).map(({ name }) => name),
    ['Old pipe'],
  );
  assert.ok(store.listRuns('p1', 10).some(({ id }) => id === 'r1'));
  assert.equal(store.findPublished('p1', 'feed')?.body, 'hello');
  assert.equal(store.reuseCachedResponse('https://a.example/')?.body, 'page');
}

for (const [release, tables] of [
  ['the first release', FIRST_RELEASE],
  ['the last release without numbered migrations', LAST_UNNUMBERED],
] as const) {
  describe(`a database of ${release}`, () => {
    it('keeps its rows and takes new ones, also when it is opened again', () => {
      makeDatabase(tables + ROWS);
      withStore((store) => {
        assertKeepsItsRows(store);
        store.saveRun(NEW_RUN);
      });
      withStore((store) => {
        assertKeepsItsRows(store);
        assert.deepEqual(store.listRuns('p1', 1), [NEW_RUN]);
      });
    });
  });
}
