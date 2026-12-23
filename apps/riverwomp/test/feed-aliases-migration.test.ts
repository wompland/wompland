import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { withoutPrivateRivers } from './support/older-schema.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const FEED = 'https://blog.example/feed.xml';
const MOVED = 'https://blog.example/rss';
const NOW = '2026-11-12T00:00:00.000Z';
const FEED_ALIASES = MIGRATIONS.findIndex((sql) => sql.includes('feed_aliases')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-aliases-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database as the release before feeds could move left it, with one listed feed. */
function storeBeforeAliases(): void {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: FEED, title: 'F' }] }, NOW);
  store.close();
  const db = new DatabaseSync(path);
  withoutPrivateRivers(db);
  db.exec('DROP TABLE feed_aliases');
  db.exec(`DELETE FROM schema_migrations WHERE version = ${FEED_ALIASES}`);
  db.close();
}

it('lets a feed of an existing database move, keeping its place in the list', () => {
  storeBeforeAliases();
  const store = openStore(path);

  store.feedAliases.move(FEED, MOVED, new Set());

  expect(store.feeds.forList(LIST).map((feed) => feed.feedUrl)).toEqual([MOVED]);
  expect(store.feedAliases.canonical(FEED)).toBe(MOVED);
  store.close();
});
