import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const NOW = '2026-12-21T00:00:00.000Z';
const OPML_LINKS = MIGRATIONS.findIndex((sql) => sql.includes('links to OPML files')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-opml-links-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('reads every stored list in full once more, so that it gains the lists it links to', () => {
  const before = openStore(path);
  before.lists.sync([LIST], NOW);
  before.lists.recordFetched(LIST, { head: {}, outlines: [], etag: '"1"', lastModified: NOW }, NOW);
  expect(before.lists.get(LIST)).toMatchObject({ etag: '"1"', lastModified: NOW });
  before.close();
  const db = new DatabaseSync(path);
  db.exec(`DELETE FROM schema_migrations WHERE version = ${OPML_LINKS}`);
  db.close();

  const upgraded = openStore(path);

  expect(upgraded.lists.get(LIST)).toMatchObject({ etag: null, lastModified: null });
  upgraded.close();
});
