import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';
import { MAX_ERROR_LENGTH, MAX_GUID_LENGTH } from '../src/parse/limits.ts';
import type { ParsedFeed, ParsedItem } from '../src/types.ts';

const LIST = 'https://example.com/list.opml';
const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';
const NOW = '2026-11-02T00:00:00.000Z';
/** As large as a field of a whole feed could be before the parser bounded it. */
const HUGE = 3_900_000;
const hugeUrl = `https://x.example/${'a'.repeat(HUGE)}`;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-limits-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function open() {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.lists.recordFetched(
    LIST,
    {
      head: {},
      outlines: [
        { xmlUrl: A, title: 'A' },
        { xmlUrl: B, title: 'B' },
      ],
    },
    NOW,
  );
  return store;
}
type TestStore = ReturnType<typeof open>;

const fetched = (store: TestStore, feedUrl: string, feed: Partial<ParsedFeed>) =>
  store.feeds.recordFetched(
    feedUrl,
    { items: [], ...feed },
    { now: NOW, nextCheckAt: NOW, oldestAllowed: NOW, etag: '"v1"' },
  );
const post = (guid: string, extra: Partial<ParsedItem> = {}): ParsedItem => ({
  guid,
  pubDate: NOW,
  title: guid.slice(0, 20),
  ...extra,
});

/** The migration that held stored rows to the parser's limits. */
const BOUNDED_FIELDS = 10;
/** The migration that cut stored push registration errors. */
const PUSH_ERRORS =
  MIGRATIONS.findIndex((sql) => sql.includes('UPDATE subscriptions SET last_error')) + 1;

/** Runs a migration again, as a database from before it would. */
function migrateAgain(version: number): void {
  const db = new DatabaseSync(path);
  db.exec(`DELETE FROM schema_migrations WHERE version = ${version}`);
  db.close();
}

describe('rows stored before the parser bounded every field', () => {
  const longGuid = 'g'.repeat(MAX_GUID_LENGTH + 500);
  const wideGuid = '€'.repeat(MAX_GUID_LENGTH);

  it('are deleted when a guid, link or enclosure is surely past its limit', () => {
    const before = open();
    fetched(before, A, {
      items: [
        post('kept'),
        post(longGuid),
        post(wideGuid),
        post('g'.repeat(HUGE)),
        post('link', { link: hugeUrl }),
        post('enclosure', { enclosure: { url: hugeUrl } }),
        post('type', {
          enclosure: { url: 'https://x.example/a', type: 't'.repeat(800) },
        }),
      ],
    });
    fetched(before, B, { items: [post('b')] });
    before.close();
    migrateAgain(BOUNDED_FIELDS);

    const store = open();
    // A guid at most three bytes a character over the limit stays as it was stored.
    const guids = store.items.forFeed(A, 10).map((item) => item.guid);
    expect(guids.sort()).toEqual(['kept', longGuid, wideGuid].sort());
    expect(store.feeds.pollState(A)?.etag).toBeNull();
    expect(store.feeds.pollState(B)?.etag).toBe('"v1"');
    store.close();
  });

  it('lose a feed link or push URLs past the limit, and the feed its validators', () => {
    const before = open();
    fetched(before, A, { link: hugeUrl, hub: hugeUrl, self: hugeUrl });
    fetched(before, B, { link: 'https://b.example/', hub: 'https://hub.example/' });
    before.close();
    migrateAgain(BOUNDED_FIELDS);

    const store = open();
    expect(store.feeds.get(A)).toMatchObject({ htmlUrl: '' });
    expect(store.feeds.pollState(A)).toMatchObject({ etag: null, push: null });
    expect(store.feeds.get(B)).toMatchObject({ htmlUrl: 'https://b.example/' });
    expect(store.feeds.pollState(B)).toMatchObject({
      etag: '"v1"',
      push: { hub: 'https://hub.example/' },
    });
    store.close();
  });

  it('keep at most a short error message, however long the error was', () => {
    const huge = `Unparseable feed: not a feed: root is <${'A'.repeat(4_000_000)}>`;
    const before = open();
    before.feeds.recordError(A, { message: huge, now: NOW, nextCheckAt: NOW });
    before.lists.recordError(LIST, { message: huge, now: NOW });
    const include = { opmlUrl: LIST, includeUrl: 'https://c.example/more.opml' };
    before.includes.record(LIST, { url: include.includeUrl, kind: 'error', message: huge }, NOW);
    expect(before.feeds.get(A)?.errorString).toHaveLength(MAX_ERROR_LENGTH);
    expect(before.lists.get(LIST)?.errorString).toHaveLength(MAX_ERROR_LENGTH);
    expect(before.includes.get(include)?.errorString).toHaveLength(MAX_ERROR_LENGTH);
    before.close();

    const db = new DatabaseSync(path);
    db.prepare('UPDATE feeds SET error_string = ? WHERE feed_url = ?').run(huge, A);
    db.close();
    migrateAgain(BOUNDED_FIELDS);
    const store = open();
    expect(store.feeds.get(A)?.errorString).toHaveLength(MAX_ERROR_LENGTH);
    store.close();
  });

  it('keep at most a short push registration error', () => {
    const huge = 'A'.repeat(4_000_000);
    const sub = {
      resourceUrl: A,
      protocol: 'rsscloud' as const,
      endpoint: 'https://cloud.example/pleaseNotify',
      topic: A,
      secret: '',
      whenConfirmed: null,
      expiresAt: null,
      lastAttemptAt: null,
      lastError: huge,
    };
    const before = open();
    before.subscriptions.put(sub);
    expect(before.subscriptions.get(A)?.lastError).toHaveLength(MAX_ERROR_LENGTH);
    before.close();

    const db = new DatabaseSync(path);
    db.prepare('UPDATE subscriptions SET last_error = ?').run(huge);
    db.close();
    migrateAgain(PUSH_ERRORS);
    const store = open();
    expect(store.subscriptions.get(A)?.lastError).toHaveLength(MAX_ERROR_LENGTH);
    store.close();
  });

  it('forget a swept guid past the limit', () => {
    const before = open();
    before.close();
    const db = new DatabaseSync(path);
    db.prepare('INSERT INTO swept_items (feed_url, guid, seen_at) VALUES (?, ?, ?)').run(
      A,
      'g'.repeat(HUGE),
      NOW,
    );
    db.prepare('INSERT INTO swept_items (feed_url, guid, seen_at) VALUES (?, ?, ?)').run(
      A,
      'short',
      NOW,
    );
    db.close();
    migrateAgain(BOUNDED_FIELDS);

    open().close();
    const after = new DatabaseSync(path);
    const guids = after.prepare('SELECT guid FROM swept_items').all();
    after.close();
    expect(guids).toEqual([{ guid: 'short' }]);
  });
});
