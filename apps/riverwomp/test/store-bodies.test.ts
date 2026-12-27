import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { renderItem, RENDER_VERSION } from '../src/render/item-body.ts';
import type { ParsedItem } from '../src/types.ts';

const LIST = 'https://example.com/list.opml';
const A = 'https://a.example/feed.xml';
const at = (hour: number) => `2026-11-02T0${hour}:00:00.000Z`;
const item: ParsedItem = { guid: 'g', pubDate: at(0), title: 'T', description: 'D' };
const drummer: ParsedItem = {
  guid: 'd',
  pubDate: at(0),
  description: 'Hi there',
  markdowntext: 'Hi *there*',
  outline: { text: 'Hi. Now <i>there</i>' },
};

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-bodies-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function open() {
  const store = openStore(path);
  store.lists.sync([LIST], at(0));
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] }, at(0));
  return store;
}

type TestStore = ReturnType<typeof open>;
const fetched = (store: TestStore, hour: number, items: ParsedItem[]) =>
  store.feeds.recordFetched(
    A,
    { items },
    { now: at(hour), nextCheckAt: at(hour), oldestAllowed: at(0), etag: `"${hour}"` },
  );
const served = (store: TestStore) => store.items.riverRows(LIST, 5)[0];
const whenUpdated = (store: TestStore) => store.items.forRiver(LIST, 5)[0]?.whenUpdated;

/** Runs `sql` on the database file while no store has it open. */
function tamper(sql: string): void {
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
}

describe('the body of a stored item', () => {
  it('is rendered from the item when it is stored, and is no part of the FeedLand river', () => {
    const store = open();
    fetched(store, 1, [item]);
    expect(served(store)).toMatchObject({ title: 'T', body: renderItem(item).body });
    expect(store.items.forRiver(LIST, 5)[0]).not.toHaveProperty('body');
    store.close();
  });

  it('is rendered from the outline of an item that has source fields', () => {
    const store = open();
    fetched(store, 1, [drummer]);
    expect(served(store)?.body).toBe(renderItem(drummer).body);
    expect(served(store)?.body).toContain('Now <i>there</i>');
    store.close();
  });

  it('is rendered again when the item changes', () => {
    const store = open();
    fetched(store, 1, [item]);
    expect(fetched(store, 2, [{ ...item, title: 'New' }])).toBe(1);
    expect(served(store)?.body).toBe(renderItem({ ...item, title: 'New' }).body);
    expect(whenUpdated(store)).toBe(at(2));
    store.close();
  });

  it('changes when only a source field changes', () => {
    const store = open();
    fetched(store, 1, [drummer]);
    const edited = { ...drummer, outline: { text: 'Edited' } };
    expect(fetched(store, 2, [edited])).toBe(1);
    expect(served(store)?.body).toBe(renderItem(edited).body);
    store.close();
  });

  it('is left as stored by a fetch that sends the same item', () => {
    const store = open();
    fetched(store, 1, [item]);
    store.close();
    tamper(`UPDATE items SET body_html = 'as stored'`);
    const reopened = open();
    expect(fetched(reopened, 2, [item])).toBe(0);
    expect(served(reopened)?.body).toBe('as stored');
    expect(whenUpdated(reopened)).toBe(at(1));
    reopened.close();
  });
});

describe('bodies built by another version of the renderer', () => {
  const builtBy = (version: string | null) => {
    const first = open();
    fetched(first, 1, [item, drummer]);
    first.close();
    tamper(`UPDATE items SET body_html = 'old'`);
    tamper(
      version === null
        ? `DELETE FROM settings WHERE key = 'render_version'`
        : `UPDATE settings SET value = '${version}' WHERE key = 'render_version'`,
    );
  };
  const bodies = (store: TestStore) =>
    store.items
      .riverRows(LIST, 5)
      .map((row) => row.body)
      .sort();

  it.each([
    ['an older version', String(RENDER_VERSION - 1)],
    ['a build from before versions', null],
  ])('are built again from their rows when the store opens after %s', (_name, version) => {
    builtBy(version);
    const store = open();
    expect(bodies(store)).toEqual([renderItem(item).body, renderItem(drummer).body].sort());
    store.close();
  });

  it('are built again without a fetch, and not as a change to their items', () => {
    builtBy('0');
    const store = open();
    expect(store.feeds.pollState(A)?.etag).toBe('"1"');
    expect(whenUpdated(store)).toBe(at(1));
    expect(fetched(store, 2, [item, drummer])).toBe(0);
    store.close();
  });

  it('are left alone once this version has built them', () => {
    builtBy(String(RENDER_VERSION));
    const store = open();
    expect(bodies(store)).toEqual(['old', 'old']);
    store.close();
  });
});

describe('a database from the release before River rendered its own bodies', () => {
  /** The schema as 0.5.1 left it, holding one item the gate had stamped. */
  function before(): void {
    const db = new DatabaseSync(path);
    db.exec(
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    MIGRATIONS.slice(0, 12).forEach((sql, index) => {
      db.exec(sql);
      db.exec(`INSERT INTO schema_migrations VALUES (${index + 1}, '${at(0)}')`);
    });
    db.exec(`INSERT INTO lists (opml_url) VALUES ('${LIST}')`);
    db.exec(
      `INSERT INTO feeds (feed_url, when_created, when_last_listed, next_check_at, etag, fetched)
       VALUES ('${A}', '${at(0)}', '${at(0)}', '${at(0)}', '"old"', 1)`,
    );
    db.exec(
      `INSERT INTO items (feed_url, guid, title, description, pub_date, when_received,
         when_updated, markdowntext, content_hash, source_gate, body_html, body_bytes, gate_input)
       VALUES ('${A}', 'g', 'T', 'D', '${at(0)}', '${at(1)}', '${at(1)}', 'Some *markdown*',
         'hash', 'gate:hash', '<p>the gate''s</p>', 20, 'gate:hash:input')`,
    );
    db.close();
  }

  it('keeps its items, with bodies of River’s own', () => {
    before();
    const store = open();
    const expected = renderItem({
      guid: 'g',
      title: 'T',
      markdowntext: 'Some *markdown*',
    }).body;
    expect(served(store)).toMatchObject({ title: 'T', body: expected });
    expect(expected).toContain('<em>markdown</em>');
    store.close();
  });

  it('fetches every feed in full once, for the source fields the gate left out', () => {
    before();
    const store = open();
    expect(store.feeds.pollState(A)?.etag).toBeNull();
    store.close();
  });

  it('drops the gate’s columns, the byte counts and their triggers', () => {
    before();
    open().close();
    const db = new DatabaseSync(path);
    const columns = db.prepare(`SELECT name FROM pragma_table_info('items')`).all();
    const triggers = db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'items_count%'`,
    );
    const names = columns.map((column) => column.name);
    expect(names).toContain('body_html');
    for (const gone of ['source_gate', 'gate_input', 'body_bytes', 'description_bytes'])
      expect(names).not.toContain(gone);
    expect(triggers.all()).toEqual([]);
    db.close();
  });
});
