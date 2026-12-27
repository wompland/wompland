import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore, type Store } from '../src/db/store.ts';
import { parseFeed } from '../src/parse/feed.ts';
import type { ParsedItem } from '../src/types.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const FEED = 'https://blog.example/feed.xml';
const WRITTEN = 'https://blog.example/?p=1&#038;q=2';
const DECODED = 'https://blog.example/?p=1&q=2';
const FEED_WRITTEN = 'https://blog.example/?feed=rss&#038;cat=5';
const FEED_DECODED = 'https://blog.example/?feed=rss&cat=5';
const at = (hour: number) => `2026-11-12T0${hour}:00:00.000Z`;
const DECODED_URLS = MIGRATIONS.findIndex((sql) => sql.includes('decoded_feed_url')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-decoded-urls-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function follow(store: Store, feedUrls: string[]): void {
  const outlines = feedUrls.map((xmlUrl) => ({ xmlUrl, title: 'F' }));
  store.lists.sync([LIST], at(0));
  store.lists.recordFetched(LIST, { head: {}, outlines }, at(0));
}

const fetched = (store: Store, feedUrl: string, hour: number, items: ParsedItem[]) =>
  store.feeds.recordFetched(
    feedUrl,
    { items },
    { now: at(hour), nextCheckAt: at(hour), oldestAllowed: at(0) },
  );

/** A database as the release that kept references in URLs left it. */
function storedBefore(fill: (store: Store) => void): void {
  const store = openStore(path);
  fill(store);
  store.close();
  const db = new DatabaseSync(path);
  db.exec(`DELETE FROM schema_migrations WHERE version = ${DECODED_URLS}`);
  db.exec(`UPDATE settings SET value = '2' WHERE key = 'render_version'`);
  db.close();
}

function upgraded<T>(read: (store: Store) => T): T {
  const store = openStore(path);
  try {
    return read(store);
  } finally {
    store.close();
  }
}

const feedOf = (first: string) =>
  parseFeed(
    `<rss version="2.0"><channel><title>F</title>
      <item>${first}<title>Old</title><pubDate>Thu, 12 Nov 2026 01:00:00 GMT</pubDate></item>
      <item><guid>n</guid><title>New</title><pubDate>Thu, 12 Nov 2026 02:00:00 GMT</pubDate></item>
    </channel></rss>`,
    { contentType: 'application/rss+xml', baseUrl: FEED },
  ).items;

describe('a post stored with a reference in its link', () => {
  const enclosure = (url: string) => ({ url, type: 'audio/mpeg' });
  const old = {
    guid: WRITTEN,
    title: 'Old',
    link: WRITTEN,
    pubDate: at(1),
    enclosure: enclosure(WRITTEN),
  };
  const newer = { guid: 'n', title: 'New', pubDate: at(2) };
  const media = `<enclosure url="${WRITTEN}" type="audio/mpeg"/>`;
  const river = (store: Store) => store.items.riverRows(LIST, 10);

  beforeEach(() =>
    storedBefore((store) => {
      follow(store, [FEED]);
      fetched(store, FEED, 3, [old, newer]);
    }),
  );

  it('gets a working link, enclosure and body before its feed is read again', () => {
    const post = upgraded((store) => river(store)[1]);
    expect(post).toMatchObject({ link: DECODED, enclosure: enclosure(DECODED) });
    expect(post?.body).toContain('href="https://blog.example/?p=1&amp;q=2"');
  });

  it.each([
    ['a guid', `<guid>${WRITTEN}</guid><link>${WRITTEN}</link>${media}`],
    ['only a link', `<link>${WRITTEN}</link>${media}`],
  ])('keeps its place, time and id when a feed that gives it %s is read again', (_, xml) => {
    upgraded((store) => {
      const before = river(store);
      expect(fetched(store, FEED, 5, feedOf(xml))).toBe(0);
      expect(river(store)).toEqual(before);
      expect(store.feeds.get(FEED)?.whenUpdated).toBe(at(2));
    });
  });

  it('does not come back once it has expired', () => {
    upgraded((store) => {
      store.items.deletePublishedBefore(at(4), at(4));
      const items = feedOf(`<guid>${WRITTEN}</guid>`);
      const window = { now: at(5), nextCheckAt: at(5), oldestAllowed: at(4) };
      expect(store.feeds.recordFetched(FEED, { items }, window)).toBe(0);
    });
  });

  it('is updated when the feed changes it', () => {
    upgraded((store) => {
      const items = feedOf(`<guid>${WRITTEN}</guid><link>${WRITTEN}2</link>${media}`);
      expect(fetched(store, FEED, 5, items)).toBe(1);
      expect(river(store)[1]?.link).toBe(`${DECODED}2`);
      expect(store.items.forRiver(LIST, 10)[1]?.whenUpdated).toBe(at(5));
    });
  });
});

describe('a feed stored with a reference in its URL', () => {
  const post = { guid: '1', title: 'One', pubDate: at(1) };
  const feedUrls = (store: Store) => store.feeds.forList(LIST).map((feed) => feed.feedUrl);

  it('moves to the decoded URL with its posts, and is due there at once', () => {
    storedBefore((store) => {
      follow(store, [FEED, FEED_WRITTEN]);
      fetched(store, FEED_WRITTEN, 3, [post]);
    });
    upgraded((store) => {
      expect(feedUrls(store)).toEqual([FEED, FEED_DECODED]);
      expect(store.feedAliases.canonical(FEED_WRITTEN)).toBe(FEED_DECODED);
      expect(store.feeds.due(at(0), 10).map((feed) => feed.feedUrl)).toContain(FEED_DECODED);
      expect(store.feeds.get(FEED_DECODED)?.whenUpdated).toBe(at(1));
      expect(fetched(store, FEED_DECODED, 5, [post])).toBe(0);
      expect(store.items.forFeed(FEED_DECODED, 10)).toHaveLength(1);
    });
  });

  it('joins the feed already kept under the decoded URL', () => {
    storedBefore((store) => {
      follow(store, [FEED_WRITTEN, FEED_DECODED]);
      fetched(store, FEED_WRITTEN, 3, [post]);
      fetched(store, FEED_DECODED, 3, [post]);
    });
    upgraded((store) => {
      expect(feedUrls(store)).toEqual([FEED_DECODED]);
      expect(store.feeds.get(FEED_WRITTEN)).toBeUndefined();
      expect(store.items.forFeed(FEED_DECODED, 10)).toHaveLength(1);
    });
  });

  it('joins the feed that the decoded URL has since moved to', () => {
    storedBefore((store) => {
      follow(store, [FEED_WRITTEN, FEED_DECODED]);
      store.feedAliases.move(FEED_DECODED, FEED, new Set());
    });
    upgraded((store) => {
      expect(feedUrls(store)).toEqual([FEED]);
      expect(store.feedAliases.canonical(FEED_WRITTEN)).toBe(FEED);
    });
  });

  it('keeps a URL whose decoded form no list could name', () => {
    const quoted = 'https://blog.example/it&#39;s.xml';
    storedBefore((store) => follow(store, [quoted]));
    expect(upgraded(feedUrls)).toEqual([quoted]);
  });

  it('keeps the validators of no list, so each is parsed again', () => {
    storedBefore((store) => {
      follow(store, [FEED]);
      store.lists.recordFetched(LIST, { head: {}, outlines: [], etag: '"1"' }, at(1));
    });
    expect(upgraded((store) => store.lists.get(LIST)?.etag)).toBeNull();
  });
});
