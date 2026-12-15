import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const FEED = 'https://blog.example/feed.xml';
const NOW = '2026-11-12T00:00:00.000Z';
const LATER = '2027-11-12T00:00:00.000Z';
const GONE_AT = MIGRATIONS.findIndex((sql) => sql.includes('gone_at')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-gone-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database as the release before feeds could be gone left it, with one listed feed. */
function storeBeforeGone(): void {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: FEED, title: 'F' }] }, NOW);
  store.close();
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE feeds DROP COLUMN gone_at');
  db.exec(`DELETE FROM schema_migrations WHERE version = ${GONE_AT}`);
  db.close();
}

it('keeps polling every feed of an existing database', () => {
  storeBeforeGone();
  const store = openStore(path);

  expect(store.feeds.due(LATER, 10).map((feed) => feed.feedUrl)).toEqual([FEED]);
  store.close();
});

it('lets a feed of an existing database be marked gone', () => {
  storeBeforeGone();
  const store = openStore(path);

  store.feeds.recordGone(FEED, NOW);

  expect(store.feeds.due(LATER, 10)).toEqual([]);
  expect(store.feeds.get(FEED)?.errorString).toBe('Gone (HTTP 410): no longer polled');
  store.close();
});
