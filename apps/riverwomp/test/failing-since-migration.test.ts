import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore, type Store } from '../src/db/store.ts';
import { follow } from './support/follow.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const INCLUDE = 'https://inc.example/inc.opml';
const FAILING = 'https://failing.example/feed.xml';
const GONE = 'https://gone.example/feed.xml';
const FAILING_SINCE = MIGRATIONS.findIndex((sql) => sql.includes('failing_since')) + 1;
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}T00:00:00.000Z`;

let dir: string;
let path: string;
let store: Store;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-failing-since-'));
  path = join(dir, 'river.db');
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const failFeed = (at: string) =>
  store.feeds.recordError(FAILING, { now: at, nextCheckAt: at, message: 'HTTP 404' });
const failInclude = (at: string) =>
  store.includes.record(LIST, { url: INCLUDE, kind: 'error', message: 'HTTP 500' }, at);
const failList = (at: string) => store.lists.recordError(LIST, { message: 'HTTP 502', now: at });
const failAll = (at: string) => [failFeed, failInclude, failList].forEach((fail) => fail(at));
const problems = () => store.problems.forUrls([LIST, INCLUDE, FAILING]);

/** A database as the release before this one left it, with everything in it failing. */
function openUpgraded(): void {
  store = openStore(path);
  follow(store, [LIST]);
  store.lists.sync([LIST], day(1));
  const outlines = [FAILING, GONE].map((xmlUrl) => ({ xmlUrl, title: 'F' }));
  store.lists.recordFetched(LIST, { head: {}, outlines }, day(1));
  for (let n = 1; n <= 5; n++) failAll(day(n));
  store.feeds.recordGone(GONE, day(3));
  store.close();
  const db = new DatabaseSync(path);
  for (const table of ['feeds', 'lists', 'list_includes'])
    db.exec(`ALTER TABLE ${table} DROP COLUMN failing_since`);
  for (const table of ['lists', 'list_includes'])
    db.exec(`ALTER TABLE ${table} DROP COLUMN ct_consecutive_errors`);
  db.exec(`DELETE FROM schema_migrations WHERE version = ${FAILING_SINCE}`);
  db.close();
  store = openStore(path);
}

it('does not say when a failure began that it found under way', () => {
  openUpgraded();
  expect(store.problems.forUrls([FAILING])).toMatchObject([{ failures: 5, since: null }]);

  for (let n = 6; n <= 10; n++) failAll(day(n));

  expect(problems()).toHaveLength(3);
  expect(problems().map((problem) => 'since' in problem && problem.since)).toEqual([
    null,
    null,
    null,
  ]);
});

it('says when the next failure began, once each has recovered', () => {
  openUpgraded();
  store.feeds.recordNotModified(FAILING, { now: day(6), nextCheckAt: day(6) });
  store.includes.record(LIST, { url: INCLUDE, kind: 'not-modified' }, day(6));
  store.lists.recordNotModified(LIST, day(6));
  expect(problems()).toEqual([]);

  for (let n = 7; n <= 11; n++) failAll(day(n));

  expect(problems()).toHaveLength(3);
  for (const problem of problems()) expect(problem).toMatchObject({ failures: 5, since: day(7) });
});

it('knows when a feed went whose only failure was the 410', () => {
  openUpgraded();
  expect(store.problems.forUrls([GONE])).toEqual([
    { url: GONE, readAs: 'feed', kind: 'gone', since: day(3) },
  ]);
});
