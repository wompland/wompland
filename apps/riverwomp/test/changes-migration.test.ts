import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { headerSignIn } from '@wompland/oidc-client/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore, type Store } from '../src/db/store.ts';
import { setup } from './support/http-app.ts';
import { ada, draft } from './support/private-river.ts';
import { RiverReader } from './support/river-reader.ts';

const LIST = 'https://lists.example/list.opml';
const FEED = 'https://blog.example/feed.xml';
const NEW_FEED = 'https://new.example/feed.xml';
const NOW = '2026-12-22T00:00:00.000Z';
const CHANGES = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE changes'));

let dir: string;
let path: string;
let riverId: string;

/** A database as the release before other womps could copy posts left it. */
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-changes-migration-'));
  path = join(dir, 'river.db');
  withDatabase((db) => {
    // Older migrations call these. There is nothing in the database for them yet.
    for (const name of ['stored_markup', 'decoded_link', 'decoded_feed_url'])
      db.function(name, (text) => text);
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT)');
    MIGRATIONS.slice(0, CHANGES).forEach((sql, index) => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(index + 1, NOW);
    });
    db.prepare('INSERT INTO lists (opml_url, when_checked) VALUES (?, ?)').run(LIST, NOW);
    addFeed(db, FEED);
    addPost(db, FEED, 'before');
  });
  const store = openStore(path);
  riverId = store.rivers.create(ada, draft('mine', LIST, true)).id;
  store.close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function withDatabase(use: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(path);
  use(db);
  db.close();
}
// These write only what the older release writes.
function addFeed(db: DatabaseSync, url: string): void {
  db.prepare(
    `INSERT INTO feeds (feed_url, when_created, when_last_listed, next_check_at, etag)
     VALUES (?1, ?2, ?2, ?2, 'old')`,
  ).run(url, NOW);
  db.prepare('INSERT INTO list_feeds (opml_url, feed_url, position) VALUES (?, ?, 0)').run(
    LIST,
    url,
  );
}
function addPost(db: DatabaseSync, feedUrl: string, guid: string): void {
  db.prepare(
    `INSERT INTO items (feed_url, guid, title, pub_date, when_received, when_updated, content_hash)
     VALUES (?1, ?2, ?2, ?3, ?3, ?3, '')`,
  ).run(feedUrl, guid, NOW);
}
async function read(
  reader: RiverReader | undefined,
): Promise<{ reader: RiverReader; came: string[] }> {
  const store: Store = openStore(path);
  const next = new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId);
  next.cursor = reader?.cursor;
  for (const [id, post] of reader?.posts ?? []) next.posts.set(id, post);
  const came = await next.read();
  store.close();
  return { reader: next, came };
}

it('gives the posts of a database from before, and reads each feed in full once more', async () => {
  expect((await read(undefined)).came).toEqual(['before']);
  const store = openStore(path);
  expect(store.feeds.pollState(FEED)).toMatchObject({ etag: null });
  store.close();
});

it('gives what the release before did after a rollback', async () => {
  const { reader } = await read(undefined);
  withDatabase((db) => {
    db.exec('PRAGMA foreign_keys = ON');
    addPost(db, FEED, 'during');
    addFeed(db, NEW_FEED);
    addPost(db, NEW_FEED, 'new feed');
    db.prepare("DELETE FROM items WHERE guid = 'before'").run();
  });
  const after = await read(reader);
  expect(after.came.toSorted()).toEqual(['during', 'new feed']);
  expect(after.reader.guids).toEqual(['during', 'new feed']);
});

it('gives the new description, not the old full text, of a post that the release before changed', async () => {
  const setText = (sql: string) =>
    withDatabase((db) => db.exec(`UPDATE items SET ${sql} WHERE guid = 'before'`));
  const textOf = ({ posts }: RiverReader) => [...posts.values()].map((post) => post.contentHtml);
  const { reader } = await read(undefined);
  setText("description = 'Short'");
  setText("content = 'All of it'");
  const full = await read(reader);
  expect(textOf(full.reader)).toEqual(['All of it']);

  setText("title = 'Edited', description = 'Short', content_hash = 'new'");
  const retitled = await read(full.reader);
  expect(textOf(retitled.reader)).toEqual(['All of it']);
  setText("description = 'Other', content_hash = 'newer'");
  expect(textOf((await read(retitled.reader)).reader)).toEqual(['Other']);
});
