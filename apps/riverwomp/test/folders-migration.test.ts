import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { flattenList } from '../src/parse/includes.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const NOW = '2026-12-21T00:00:00.000Z';
const FOLDERS = MIGRATIONS.findIndex((sql) => sql.includes('folders_json')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-folders-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const FEED = { xmlUrl: 'https://a.example/feed.xml', title: 'A' };
const INCLUDE = 'https://inc.example/inc.opml';

/** What a build from before folders stored: feeds and entries that know of none. */
function storeWithoutFolders(): void {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.recordListRefresh(
    {
      opmlUrl: LIST,
      fetched: {
        head: {},
        entries: [
          { kind: 'feed', outline: FEED },
          { kind: 'include', url: INCLUDE },
        ],
        etag: '"1"',
        lastModified: NOW,
      },
      outlines: [FEED],
      includes: [{ url: INCLUDE, kind: 'fetched', opml: { head: {}, entries: [] }, etag: '"2"' }],
    },
    NOW,
  );
  store.close();
  const db = new DatabaseSync(path);
  db.exec(`ALTER TABLE list_feeds DROP COLUMN folders_json;
    DELETE FROM schema_migrations WHERE version = ${FOLDERS}`);
  db.close();
}

it('keeps every stored list, and reads each in full once more for its folders', () => {
  storeWithoutFolders();

  const upgraded = openStore(path);

  expect(upgraded.lists.feedUrls(LIST)).toEqual([FEED.xmlUrl]);
  expect(upgraded.lists.folders(LIST)).toEqual([]);
  expect(upgraded.lists.get(LIST)).toMatchObject({ etag: null, lastModified: null });
  expect(upgraded.includes.get({ opmlUrl: LIST, includeUrl: INCLUDE })).toMatchObject({
    etag: null,
    lastModified: null,
  });
  upgraded.close();
});

it('still follows the entries stored before, in case the next fetch fails', async () => {
  storeWithoutFolders();
  const upgraded = openStore(path);
  const entries = upgraded.lists.get(LIST)?.entries ?? [];

  const flat = await flattenList({ url: LIST, opml: { head: {}, entries } }, async () => ({
    head: {},
    entries: [{ kind: 'feed', outline: { ...FEED, xmlUrl: 'https://b.example/feed.xml' } }],
  }));

  expect(flat.outlines.map((o) => o.folders?.[0]?.title)).toEqual([undefined, 'inc.example']);
  upgraded.close();
});
