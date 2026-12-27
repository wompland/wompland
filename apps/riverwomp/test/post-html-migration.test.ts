import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { parseFeed } from '../src/parse/feed.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const FEED = 'https://blog.example/feed.xml';
const NOW = '2026-12-27T00:00:00.000Z';
const REPAIR = MIGRATIONS.findIndex((sql) => sql.includes('in the HTML of posts')) + 1;
const BODY = `<rss><channel><title>Blog</title><item><guid>1</guid>
  <description>&lt;img src=&#34;https://blog.example/a.jpg&#34;&gt;</description></item></channel></rss>`;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-post-html-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database as the release before the repair left it, with a post whose picture is broken. */
function storeWithBrokenPost(): void {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: FEED, title: 'F' }] }, NOW);
  const broken = { guid: '1', description: '<img src="https://blog.example/%22a.jpg%22" />' };
  store.items.upsertAll(FEED, [broken], { now: NOW, oldestAllowed: '' });
  store.close();
  const db = new DatabaseSync(path);
  db.exec(`UPDATE feeds SET etag = '"1"', last_modified = 'then'`);
  db.exec(`DELETE FROM schema_migrations WHERE version = ${REPAIR}`);
  db.close();
}

it('reads every feed in full again, which repairs its stored posts in place', () => {
  storeWithBrokenPost();
  const store = openStore(path);

  expect(store.feeds.due(NOW, 1)).toMatchObject([
    { feedUrl: FEED, etag: null, lastModified: null },
  ]);

  const { items } = parseFeed(BODY, { contentType: 'text/xml', baseUrl: FEED });
  const counts = store.items.upsertAll(FEED, items, { now: NOW, oldestAllowed: '' });
  expect(counts).toEqual({ added: 0, updated: 1 });
  expect(store.items.synced(1).contentHtml).toBe('<img src="https://blog.example/a.jpg" />');
  store.close();
});
