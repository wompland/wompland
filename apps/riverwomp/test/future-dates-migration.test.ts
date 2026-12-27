import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const FEED = 'https://blog.example/feed.xml';
const EARLIER = '2026-12-26T00:00:00.000Z';
const SEEN = '2026-12-27T00:00:00.000Z';
const AHEAD = '2026-12-27T20:00:00.000Z';
const REPAIR = MIGRATIONS.findIndex((sql) => sql.includes('dated ahead')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-future-dates-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database as the release before the repair left it, with a post and a feed dated ahead. */
function storeWithDatesAhead(): void {
  const store = openStore(path);
  store.lists.sync([LIST], SEEN);
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: FEED, title: 'F' }] }, SEEN);
  const items = [{ guid: 'ahead' }, { guid: 'past', pubDate: EARLIER }];
  store.feeds.recordFetched(FEED, { items }, { now: SEEN, nextCheckAt: SEEN, oldestAllowed: '' });
  store.close();
  const db = new DatabaseSync(path);
  db.exec(`UPDATE items SET pub_date = '${AHEAD}' WHERE guid = 'ahead'`);
  db.exec(`UPDATE feeds SET pub_date = '${AHEAD}', when_updated = '${AHEAD}'`);
  db.exec('ALTER TABLE swept_items DROP COLUMN content_hash');
  db.exec(`DELETE FROM schema_migrations WHERE version = ${REPAIR}`);
  db.close();
}

it('brings stored dates that were ahead back to when River saw them', () => {
  storeWithDatesAhead();
  const store = openStore(path);
  expect(store.items.forFeed(FEED, 5).map(({ guid, pubDate }) => [guid, pubDate])).toEqual([
    ['ahead', SEEN],
    ['past', EARLIER],
  ]);
  expect(store.feeds.get(FEED)).toMatchObject({ pubDate: SEEN, whenUpdated: SEEN });
  store.close();
});
