import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Database } from '../src/db/database.ts';
import { FEEDLAND_CONTENT_BYTES } from '../src/db/feedland-items.ts';
import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { MAX_STORED_HTML_LENGTH } from '../src/parse/limits.ts';
import { storedMarkup } from '../src/parse/html.ts';
import { renderItem } from '../src/render/item-body.ts';
import type { ItemRecord, ParsedItem } from '../src/types.ts';
import { A, LIST, ago, q, setup } from './support/http-app.ts';

/** About 116 KB, within the stored limit, so 36 fit in one response and the rest do not. */
const BIG = `<p>${'Words and <b>more</b> words. '.repeat(4_000)}</p>`;
const FIT = Math.floor(FEEDLAND_CONTENT_BYTES / Buffer.byteLength(BIG));
const RIVER = `/getriverfromopml?url=${q(LIST)}`;
const ENDPOINTS = [RIVER, `/getriver?url=${q(LIST)}`, `/getfeeditems?url=${q(A)}&maxItems=100`];
const WINDOW = { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) };

function withItems(items: ParsedItem[]) {
  const app = setup();
  app.deps.store.feeds.recordFetched(A, { items }, WINDOW);
  return app;
}

const newestFirst = (count: number, item: (n: number) => Partial<ParsedItem>) =>
  Array.from({ length: count }, (_, n): ParsedItem => ({
    guid: `big${n}`,
    pubDate: ago(0.5 + n / 1_000),
    ...item(n),
  }));

const big = (count: number): ParsedItem[] =>
  newestFirst(count, (n) => ({
    title: `Post ${n}`,
    description: BIG,
    markdowntext: `# Post ${n}`,
  }));

function ours(path: string, body: unknown): ItemRecord[] {
  const items = path.startsWith('/getfeeditems')
    ? (body as ItemRecord[])
    : (body as { feeds: { items: ItemRecord[] }[] }).feeds.flatMap((s) => s.items);
  return items.filter((item) => item.guid.startsWith('big'));
}

/** Bytes of every string SQLite hands back while `work` runs. */
async function bytesRead(work: () => unknown): Promise<number> {
  let bytes = 0;
  const all = Database.prototype.all;
  vi.spyOn(Database.prototype, 'all').mockImplementation(function (this: Database, ...a) {
    const rows = all.apply(this, a);
    for (const value of rows.flatMap(Object.values))
      if (typeof value === 'string') bytes += Buffer.byteLength(value);
    return rows;
  });
  await work();
  return bytes;
}

const dirs: string[] = [];

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'river-feedland-'));
  dirs.push(dir);
  return join(dir, 'river.db');
}

/** A river stored in a file, so a test can count what reading it takes. */
function fileRiver(items: ParsedItem[]): string {
  const path = tempPath();
  const store = openStore(path);
  store.lists.sync([LIST], ago(0));
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] }, ago(0));
  store.feeds.recordFetched(A, { items }, WINDOW);
  store.close();
  return path;
}

/** The river as `/getriverfromopml` reads it. */
function readRiver(path: string): ItemRecord[] {
  const store = openStore(path);
  const items = store.items.forRiver(LIST, 300);
  store.close();
  return items;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.each(ENDPOINTS)('%s over more content than one response sends', (path) => {
  it('sends items whole newest first while they fit, and the rest as text', async () => {
    const res = await withItems(big(50)).app.request(path);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(Buffer.byteLength(text)).toBeLessThan(FEEDLAND_CONTENT_BYTES + 100_000);
    const items = ours(path, JSON.parse(text));
    expect(items).toHaveLength(50);
    expect(items.slice(0, FIT).map((item) => item.description)).toEqual(Array(FIT).fill(BIG));
    for (const item of items) expect(item).not.toHaveProperty('markdowntext');
    for (const item of items.slice(FIT)) {
      expect(item.title).toMatch(/^Post \d+$/);
      expect(item.description).toMatch(/^Words and more words\. .*…$/);
      expect(item.description).not.toMatch(/[<>]/);
      expect(item.description.length).toBeLessThanOrEqual(1_001);
    }
  });

  it('reads no more content than the response has room for', async () => {
    const { app } = withItems(big(50));
    const bytes = await bytesRead(() => app.request(path));
    expect(bytes).toBeLessThan(FEEDLAND_CONTENT_BYTES + 200_000);
  });
});

describe('a FeedLand river past its room', () => {
  it('sends every item that fits to the byte, and none past it', async () => {
    const full = 'x'.repeat(MAX_STORED_HTML_LENGTH);
    const fill = FEEDLAND_CONTENT_BYTES / MAX_STORED_HTML_LENGTH;
    const items = newestFirst(fill + 1, (n) => ({
      description: n < fill ? full : '<p>one more</p>',
    }));
    const body = await (await withItems(items).app.request(RIVER)).json();
    const sent = ours(RIVER, body);
    expect(sent.filter((item) => item.description === full)).toHaveLength(fill);
    expect(sent.at(-1)?.description).toBe('one more');
  });

  it('stays within six times its room for descriptions at their limit', async () => {
    const controls = '\u0001'.repeat(MAX_STORED_HTML_LENGTH);
    const items = newestFirst(40, () => ({ description: controls }));
    const text = await (await withItems(items).app.request(RIVER)).text();
    const whole = ours(RIVER, JSON.parse(text)).filter((item) => item.description === controls);
    expect(whole).toHaveLength(FEEDLAND_CONTENT_BYTES / MAX_STORED_HTML_LENGTH);
    expect(Buffer.byteLength(text)).toBeLessThan(6 * FEEDLAND_CONTENT_BYTES + 100_000);
  });

  it('counts an item again when it changes', async () => {
    const small = big(50).map((item) => ({ ...item, description: '<p>Small</p>' }));
    const app = withItems(small);
    app.deps.store.feeds.recordFetched(A, { items: big(50) }, WINDOW);
    const body = await (await app.app.request(RIVER)).json();
    const whole = ours(RIVER, body).filter((item) => item.description === BIG);
    expect(whole).toHaveLength(FIT);
  });

  it('never cuts a description inside a tag', async () => {
    const src = `https://a.example/${'y'.repeat(8_000)}`;
    const items: ParsedItem[] = [
      ...big(FIT),
      {
        guid: 'big-tag',
        pubDate: ago(0.9),
        description: `Short words. <img src="${src}"><p>${'z'.repeat(100_000)}</p>`,
      },
    ];
    const body = await (await withItems(items).app.request(RIVER)).json();
    const cut = ours(RIVER, body).find((item) => item.guid === 'big-tag');
    expect(cut?.description).toBe('Short words.…');
  });

  it('sends a description whole, and reads no source field to send it', async () => {
    const markdown = 'm'.repeat(250_000);
    const items = newestFirst(30, (n) => ({
      description: `<p>Post ${n} in <b>bold</b></p>`,
      markdowntext: markdown,
    }));
    const path = fileRiver(items);
    let sent: ItemRecord[] = [];
    const read = await bytesRead(() => (sent = readRiver(path)));
    expect(sent.map((item) => item.description)).toEqual(items.map((item) => item.description));
    for (const item of sent) expect(item).not.toHaveProperty('markdowntext');
    expect(read).toBeLessThan(markdown.length);
  });
});

describe('items stored before River kept descriptions to their limit', () => {
  const VERSION = MIGRATIONS.findIndex((sql) => sql.includes('stored_markup')) + 1;

  /** A database as the release before VERSION left it, holding these descriptions. */
  function storedBefore(descriptions: string[]): string {
    const path = tempPath();
    const db = new DatabaseSync(path);
    db.exec(
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    MIGRATIONS.slice(0, VERSION - 1).forEach((sql, n) => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(n + 1, ago(1));
    });
    db.prepare(
      `INSERT INTO feeds (feed_url, when_created, when_last_listed, next_check_at)
       VALUES (?, ?, ?, ?)`,
    ).run(A, ago(1), ago(1), ago(1));
    const insert = db.prepare(
      `INSERT INTO items (feed_url, guid, description, pub_date, when_received,
         when_updated, content_hash, body_html, gate_input)
       VALUES (?, ?, ?, ?, ?, ?, 'hash', 'built', 'decided')`,
    );
    descriptions.forEach((d, n) => insert.run(A, `g${n}`, d, ago(1), ago(1), ago(1)));
    db.close();
    return path;
  }

  function migrated(path: string) {
    openStore(path).close();
    const db = new DatabaseSync(path);
    const rows = db
      .prepare('SELECT guid, description, content_hash, body_html FROM items ORDER BY guid')
      .all();
    const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all('items');
    const triggers = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'items_count%'",
    );
    const result = {
      descriptions: rows.map((row) => row.description),
      kept: rows.map((row) => [row.content_hash, row.body_html]),
      columns: columns.map((row) => row.name),
      triggers: triggers.all(),
    };
    db.close();
    return result;
  }

  it('cuts one over the limit as the parser does', () => {
    const long = `<p>${'a'.repeat(MAX_STORED_HTML_LENGTH)}</p><p>later</p>`;
    const { descriptions } = migrated(storedBefore([long]));
    expect(descriptions).toEqual([storedMarkup(long)]);
    expect(descriptions[0]).toBe('a'.repeat(MAX_STORED_HTML_LENGTH));
  });

  it('keeps a cut item’s hash, so it is not marked updated, and builds its body from the cut', () => {
    const long = `<p>${'a'.repeat(MAX_STORED_HTML_LENGTH)}</p>`;
    const body = renderItem({ guid: 'g0', description: storedMarkup(long) }).body;
    expect(migrated(storedBefore([long])).kept).toEqual([['hash', body]]);
  });

  it('keeps one whose bytes are over the limit but whose characters are not', () => {
    const euros = `<p>${'€'.repeat(MAX_STORED_HTML_LENGTH - 10)}</p>`;
    expect(migrated(storedBefore([euros, '<p>short</p>'])).descriptions).toEqual([
      euros,
      '<p>short</p>',
    ]);
  });

  it('drops the byte counts and the triggers that kept them', () => {
    const { columns, triggers } = migrated(storedBefore([]));
    expect(columns).not.toContain('description_bytes');
    expect(columns).not.toContain('source_bytes');
    expect(triggers).toEqual([]);
  });
});
