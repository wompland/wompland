import { describe, expect, it } from 'vitest';

import { openStore } from '../src/db/store.ts';
import type { ParsedFeed } from '../src/types.ts';

const LIST = 'https://example.com/list.opml';
const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';

function setup() {
  const store = openStore(':memory:');
  store.lists.sync([LIST], '2026-11-01T00:00:00.000Z');
  store.lists.recordFetched(
    LIST,
    {
      head: { title: 'Test', 'source:cloud': 'https://rpc.example/pleaseNotify' },
      outlines: [
        { xmlUrl: A, title: 'Feed A (opml)', htmlUrl: 'https://a.example/' },
        { xmlUrl: B, title: 'Feed B (opml)' },
      ],
    },
    '2026-11-01T00:00:00.000Z',
  );
  return store;
}

const meta = (now: string) => ({
  now,
  nextCheckAt: now,
  oldestAllowed: '2026-10-01T00:00:00.000Z',
});

describe('store', () => {
  it('gives every listed feed whenCreated and its OPML title before the first fetch', () => {
    const feeds = setup().feeds.forList(LIST);
    expect(feeds.map((f) => [f.feedUrl, f.title, f.whenCreated])).toEqual([
      [A, 'Feed A (opml)', '2026-11-01T00:00:00.000Z'],
      [B, 'Feed B (opml)', '2026-11-01T00:00:00.000Z'],
    ]);
    expect(feeds[0]?.htmlUrl).toBe('https://a.example/');
  });

  it('keeps the OPML head, namespaced keys included', () => {
    expect(setup().lists.get(LIST)?.head['source:cloud']).toBe('https://rpc.example/pleaseNotify');
  });

  it('counts new and changed items, keeps ids stable, and bumps whenUpdated only on change', () => {
    const store = setup();
    const feed: ParsedFeed = {
      title: 'Feed A',
      items: [{ guid: '1', title: 'One', pubDate: '2026-11-02T00:00:00.000Z' }],
    };
    expect(store.feeds.recordFetched(A, feed, meta('2026-11-02T01:00:00.000Z'))).toBe(1);
    const id = store.items.forFeed(A, 5)[0]?.id;
    expect(store.feeds.recordFetched(A, feed, meta('2026-11-02T02:00:00.000Z'))).toBe(0);
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-02T00:00:00.000Z');
    expect(store.feeds.get(A)?.title).toBe('Feed A');

    feed.items[0]!.title = 'One, edited';
    expect(store.feeds.recordFetched(A, feed, meta('2026-11-02T03:00:00.000Z'))).toBe(1);
    expect(store.items.forFeed(A, 5)[0]).toMatchObject({
      id,
      title: 'One, edited',
      whenReceived: '2026-11-02T01:00:00.000Z',
    });
  });

  it('skips items older than the TTL so a sweep and the next poll agree', () => {
    const store = setup();
    const feed: ParsedFeed = {
      items: [{ guid: 'old', pubDate: '2026-09-01T00:00:00.000Z' }],
    };
    expect(store.feeds.recordFetched(A, feed, meta('2026-11-02T00:00:00.000Z'))).toBe(0);
  });

  it('builds the river from listed feeds only, newest first, up to the most it may show', () => {
    const store = setup();
    store.feeds.recordFetched(
      A,
      {
        items: [
          { guid: 'a1', pubDate: '2026-11-03T00:00:00.000Z' },
          { guid: 'a0', pubDate: '2026-10-20T00:00:00.000Z' },
        ],
      },
      meta('2026-11-03T00:00:00.000Z'),
    );
    store.feeds.recordFetched(
      B,
      { items: [{ guid: 'b1', pubDate: '2026-11-04T00:00:00.000Z' }] },
      meta('2026-11-04T00:00:00.000Z'),
    );
    expect(store.items.forRiver(LIST, 10).map((i) => i.guid)).toEqual(['b1', 'a1', 'a0']);
    expect(store.items.forRiver(LIST, 2).map((i) => i.guid)).toEqual(['b1', 'a1']);

    store.lists.recordFetched(
      LIST,
      { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] },
      '2026-11-05T00:00:00.000Z',
    );
    expect(store.items.forRiver(LIST, 10).map((i) => i.guid)).toEqual(['a1', 'a0']);
    expect(store.subscriptions.isFollowed(B)).toBe(false);
  });

  it('counts feed retention from when the feed left its last list', () => {
    const store = setup();
    store.lists.recordFetched(
      LIST,
      { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] },
      '2026-11-05T00:00:00.000Z',
    );
    const sweepFeeds = (feedsBefore: string) =>
      store.sweep({
        now: '2026-12-10T00:00:00.000Z',
        itemsBefore: '2026-11-01T00:00:00.000Z',
        feedsBefore,
        tombstonesBefore: '2025-12-10T00:00:00.000Z',
        removalsBefore: '2025-12-10T00:00:00.000Z',
      }).feeds;
    expect(sweepFeeds('2026-11-05T00:00:00.000Z')).toBe(0);
    expect(store.feeds.get(B)).toBeDefined();
    expect(sweepFeeds('2026-11-06T00:00:00.000Z')).toBe(1);
  });

  it('counts feed retention from when the last river naming their list went', () => {
    const store = setup();
    store.lists.sync([], '2026-12-15T00:00:00.000Z');
    const sweepFeeds = (feedsBefore: string) =>
      store.sweep({
        now: '2026-12-20T00:00:00.000Z',
        itemsBefore: '2026-11-01T00:00:00.000Z',
        feedsBefore,
        tombstonesBefore: '2025-12-20T00:00:00.000Z',
        removalsBefore: '2025-12-20T00:00:00.000Z',
      }).feeds;
    expect(sweepFeeds('2026-12-10T00:00:00.000Z')).toBe(0);
    expect(sweepFeeds('2026-12-16T00:00:00.000Z')).toBe(2);
  });

  it('sweeps expired items and feeds no list has named for the retention period', () => {
    const store = setup();
    store.feeds.recordFetched(
      A,
      { items: [{ guid: 'a1', pubDate: '2026-11-02T00:00:00.000Z' }] },
      meta('2026-11-02T00:00:00.000Z'),
    );
    store.lists.recordFetched(
      LIST,
      { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] },
      '2026-11-05T00:00:00.000Z',
    );
    expect(
      store.sweep({
        now: '2026-12-03T00:00:00.000Z',
        itemsBefore: '2026-11-01T00:00:00.000Z',
        feedsBefore: '2026-11-06T00:00:00.000Z',
        tombstonesBefore: '2025-12-03T00:00:00.000Z',
        removalsBefore: '2025-12-03T00:00:00.000Z',
      }),
    ).toEqual({
      items: 0,
      feeds: 1,
    });
    expect(store.feeds.get(B)).toBeUndefined();
    expect(
      store.sweep({
        now: '2026-12-03T00:00:00.000Z',
        itemsBefore: '2026-11-03T00:00:00.000Z',
        feedsBefore: '2026-11-03T00:00:00.000Z',
        tombstonesBefore: '2025-12-03T00:00:00.000Z',
        removalsBefore: '2025-12-03T00:00:00.000Z',
      }),
    ).toEqual({
      items: 1,
      feeds: 0,
    });
  });
});

describe('whenUpdated, the blogroll "when" column', () => {
  it('is the newest post date, even when every post is older than the item TTL', () => {
    const store = setup();
    const feed: ParsedFeed = {
      items: [{ guid: 'old', pubDate: '2026-08-01T00:00:00.000Z' }],
    };
    store.feeds.recordFetched(A, feed, meta('2026-11-02T00:00:00.000Z'));
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-08-01T00:00:00.000Z');
  });

  it('is when a later fetch found a new post, however early the post is dated', () => {
    const store = setup();
    const midnight = '2026-11-13T00:00:00.000Z';
    store.feeds.recordFetched(
      A,
      { items: [{ guid: 'a', pubDate: '2026-11-12T00:00:00.000Z' }] },
      meta('2026-11-12T09:00:00.000Z'),
    );
    store.feeds.recordFetched(
      A,
      {
        items: [
          { guid: 'b', pubDate: midnight },
          { guid: 'a', pubDate: '2026-11-12T00:00:00.000Z' },
        ],
      },
      meta('2026-11-13T08:00:00.000Z'),
    );
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-13T08:00:00.000Z');
  });

  it('does not move when a fetch only edits posts it already had', () => {
    const store = setup();
    const post = { guid: 'a', title: 'A', pubDate: '2026-11-01T00:00:00.000Z' };
    store.feeds.recordFetched(A, { items: [post] }, meta('2026-11-02T00:00:00.000Z'));
    const edited = { items: [{ ...post, title: 'A, edited' }] };
    expect(store.feeds.recordFetched(A, edited, meta('2026-11-03T00:00:00.000Z'))).toBe(1);
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-01T00:00:00.000Z');
  });

  it('never moves backward', () => {
    const store = setup();
    store.feeds.recordFetched(A, { items: [{ guid: 'a' }] }, meta('2026-11-06T00:00:00.000Z'));
    store.feeds.recordFetched(
      A,
      { items: [{ guid: 'b', pubDate: '2026-10-20T00:00:00.000Z' }] },
      meta('2026-11-05T00:00:00.000Z'),
    );
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-06T00:00:00.000Z');
  });

  it('is never ahead of the fetch', () => {
    const store = setup();
    const items = [{ guid: 'a', pubDate: '2026-11-02T20:00:00.000Z' }];
    store.feeds.recordFetched(
      A,
      { items, pubDate: '2026-11-02T20:00:00.000Z' },
      meta('2026-11-02T00:00:00.000Z'),
    );
    expect(store.feeds.get(A)).toMatchObject({
      whenUpdated: '2026-11-02T00:00:00.000Z',
      pubDate: '2026-11-02T00:00:00.000Z',
    });
  });

  it('does not move when a feed dates the same post at the time of every fetch', () => {
    const store = setup();
    const fetchAt = (now: string) =>
      store.feeds.recordFetched(A, { items: [{ guid: 'a', pubDate: now }] }, meta(now));
    fetchAt('2026-11-02T00:00:00.000Z');
    fetchAt('2026-11-02T01:00:00.000Z');
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-02T00:00:00.000Z');
  });

  it('uses the fetch time for undated posts on a first fetch', () => {
    const store = setup();
    store.feeds.recordFetched(
      A,
      {
        items: [{ guid: 'undated' }, { guid: 'a', pubDate: '2026-11-01T00:00:00.000Z' }],
      },
      meta('2026-11-04T00:00:00.000Z'),
    );
    expect(store.feeds.get(A)?.whenUpdated).toBe('2026-11-04T00:00:00.000Z');
  });
});

describe('item records', () => {
  it('always carry a description string, since riverviewer.js reads its length', () => {
    const store = setup();
    store.feeds.recordFetched(
      A,
      { items: [{ guid: 'bare', link: 'https://a.example/1' }] },
      meta('2026-11-02T00:00:00.000Z'),
    );
    expect(store.items.forFeed(A, 1)[0]?.description).toBe('');
  });

  it('never carry markdowntext or outline, which a FeedLand client writes into its page', () => {
    const store = setup();
    const outline = { text: 'Title', type: 'outline', subs: [{ text: 'One' }] };
    const pubDate = '2026-11-02T00:00:00.000Z';
    store.feeds.recordFetched(
      A,
      {
        items: [
          { guid: 'drummer', pubDate, markdowntext: 'One', outline },
          { guid: 'plain', pubDate },
        ],
      },
      meta('2026-11-02T01:00:00.000Z'),
    );
    for (const item of [...store.items.forFeed(A, 2), ...store.items.forRiver(LIST, 2)]) {
      expect(item).not.toHaveProperty('markdowntext');
      expect(item).not.toHaveProperty('outline');
    }
    expect(store.items.forFeed(A, 2).map((item) => item.guid)).toContain('drummer');
  });

  it('read as changed when an item gains an outline', () => {
    const store = setup();
    const item = { guid: '1', pubDate: '2026-11-02T00:00:00.000Z' };
    store.feeds.recordFetched(A, { items: [item] }, meta('2026-11-02T01:00:00.000Z'));
    const outline = { text: 'Now outlined' };
    expect(
      store.feeds.recordFetched(
        A,
        { items: [{ ...item, outline }] },
        meta('2026-11-02T02:00:00.000Z'),
      ),
    ).toBe(1);
  });

  it('update when only the markdown or only the outline of a post changes', () => {
    const store = setup();
    const first = {
      guid: '1',
      pubDate: '2026-11-02T00:00:00.000Z',
      markdowntext: 'Draft',
      outline: { text: 'Draft', subs: [{ text: 'One' }] },
    };
    const refetch = (item: typeof first, now: string) =>
      store.feeds.recordFetched(A, { items: [item] }, meta(now));
    refetch(first, '2026-11-02T01:00:00.000Z');

    const edited = { ...first, markdowntext: 'Edited' };
    expect(refetch(edited, '2026-11-02T02:00:00.000Z')).toBe(1);
    expect(store.items.forFeed(A, 1)[0]?.whenUpdated).toBe('2026-11-02T02:00:00.000Z');

    const outline = { text: 'Draft', subs: [{ text: 'One, edited' }] };
    expect(refetch({ ...edited, outline }, '2026-11-02T03:00:00.000Z')).toBe(1);
    expect(store.items.forFeed(A, 1)[0]?.whenUpdated).toBe('2026-11-02T03:00:00.000Z');
  });
});

it('gives a post stored undated the date its feed has for it later, and keeps other dates', () => {
  const store = setup();
  const now = '2026-11-02T00:00:00.000Z';
  const window = { now, nextCheckAt: now, oldestAllowed: '2026-10-01' };
  const fetched = (undated: string | undefined, dated: string): ParsedFeed => ({
    items: [
      { guid: 'undated', title: 'U', ...(undated && { pubDate: undated }) },
      { guid: 'dated', title: 'D', pubDate: dated },
    ],
  });
  store.feeds.recordFetched(A, fetched(undefined, '2026-10-20T00:00:00.000Z'), window);
  const again = fetched('2026-10-10T00:00:00.000Z', '2026-10-30T00:00:00.000Z');
  store.feeds.recordFetched(A, again, window);
  expect(store.items.forFeed(A, 5).map(({ guid, pubDate }) => [guid, pubDate])).toEqual([
    ['dated', '2026-10-20T00:00:00.000Z'],
    ['undated', '2026-10-10T00:00:00.000Z'],
  ]);
});

describe('a post dated ahead of its fetch', () => {
  const SEEN = '2026-11-02T00:00:00.000Z';
  const TOMORROW = '2026-11-02T20:00:00.000Z';
  const dates = (store: ReturnType<typeof setup>) =>
    store.items.forFeed(A, 5).map((item) => item.pubDate);
  const fetchAt = (store: ReturnType<typeof setup>, now: string, pubDate?: string) =>
    store.feeds.recordFetched(
      A,
      { items: [{ guid: 'a', title: 'A', ...(pubDate && { pubDate }) }] },
      meta(now),
    );

  it('gets the time River first saw it, and keeps it when its date comes', () => {
    const store = setup();
    fetchAt(store, SEEN, TOMORROW);
    expect(dates(store)).toEqual([SEEN]);
    fetchAt(store, '2026-11-03T00:00:00.000Z', TOMORROW);
    expect(dates(store)).toEqual([SEEN]);
  });

  it('keeps it too when the date was too far ahead for the parser to give', () => {
    const store = setup();
    fetchAt(store, SEEN);
    fetchAt(store, '2026-11-04T06:00:00.000Z', '2026-11-05T00:00:00.000Z');
    fetchAt(store, '2026-11-06T00:00:00.000Z', '2026-11-05T00:00:00.000Z');
    expect(dates(store)).toEqual([SEEN]);
  });

  it('gets an earlier date that its feed corrects it to', () => {
    const store = setup();
    fetchAt(store, SEEN, TOMORROW);
    fetchAt(store, TOMORROW, '2026-11-01T20:00:00.000Z');
    expect(dates(store)).toEqual(['2026-11-01T20:00:00.000Z']);
  });
});

describe('swept items', () => {
  const T0 = '2026-11-02T00:00:00.000Z';
  const T31 = '2026-12-03T00:00:00.000Z';
  const window = (now: string, oldestAllowed: string) => ({
    now,
    nextCheckAt: now,
    oldestAllowed,
  });
  const sweepAt = (store: ReturnType<typeof setup>, now: string, tombstonesBefore: string) =>
    store.sweep({
      now,
      itemsBefore: '2026-11-03T00:00:00.000Z',
      feedsBefore: '2026-01-01T00:00:00.000Z',
      tombstonesBefore,
      removalsBefore: tombstonesBefore,
    });
  const undated: ParsedFeed = { items: [{ guid: 'undated', title: 'No date' }] };

  it('do not come back as new when the feed still carries them undated', () => {
    const store = setup();
    expect(store.feeds.recordFetched(A, undated, window(T0, '2026-10-01'))).toBe(1);
    expect(sweepAt(store, T31, '2025-12-03').items).toBe(1);

    const changed = store.feeds.recordFetched(A, undated, window(T31, '2026-11-03'));
    expect(changed).toBe(0);
    expect(store.items.forFeed(A, 5)).toEqual([]);
    expect(store.feeds.get(A)?.whenUpdated).toBe(T0);
  });

  it.each([
    ['a second before', '2026-11-01T23:59:59.000Z', '2026-12-02T23:59:59.000Z'],
    ['an hour after', '2026-11-02T01:00:00.000Z', '2026-12-03T01:00:00.000Z'],
  ])('do not come back when their feed dates them %s every fetch', (_, first, later) => {
    const store = setup();
    const dated = (pubDate: string): ParsedFeed => ({ items: [{ guid: 'now', pubDate }] });
    store.feeds.recordFetched(A, dated(first), window(T0, '2026-10-01'));
    expect(sweepAt(store, T31, '2025-12-03').items).toBe(1);

    expect(store.feeds.recordFetched(A, dated(later), window(T31, '2026-11-03'))).toBe(0);
  });

  it('do not come back when their feed dated them up to a day ahead of the first fetch', () => {
    const store = setup();
    const ahead: ParsedFeed = { items: [{ guid: 'ahead', pubDate: '2026-11-02T20:00:00.000Z' }] };
    store.feeds.recordFetched(A, ahead, window(T0, '2026-10-01'));
    const sweep = '2026-12-02T01:00:00.000Z';
    expect(sweepAt(store, sweep, '2025-12-03').items).toBe(1);

    const next = window(sweep, '2026-11-02T01:00:00.000Z');
    expect(store.feeds.recordFetched(A, ahead, next)).toBe(0);
  });

  it('let a dated post republished with a fresh date come back', () => {
    const store = setup();
    const dated = (pubDate: string): ParsedFeed => ({
      items: [{ guid: 'post', title: 'Post', pubDate }],
    });
    store.feeds.recordFetched(A, dated('2026-11-02T00:00:00.000Z'), window(T0, '2026-10-01'));
    expect(sweepAt(store, T31, '2025-12-03').items).toBe(1);

    const republished = dated('2026-12-02T00:00:00.000Z');
    expect(store.feeds.recordFetched(A, republished, window(T31, '2026-11-03'))).toBe(1);
    expect(store.items.forFeed(A, 5).map((i) => i.guid)).toEqual(['post']);
  });

  it('take posts that were stored undated and turn out to be old', () => {
    const store = setup();
    store.feeds.recordFetched(A, undated, window(T0, '2026-10-01'));
    const items = [{ guid: 'undated', title: 'No date', pubDate: '2026-09-01T00:00:00.000Z' }];
    store.feeds.recordFetched(A, { items }, window(T0, '2026-10-01'));
    expect(sweepAt(store, T0, '2025-12-03').items).toBe(1);
    expect(store.items.forFeed(A, 5)).toEqual([]);
  });

  it('come back rewritten, even in the minute they are published, and take later edits', () => {
    const store = setup();
    const post = (title: string, pubDate: string): ParsedFeed => ({
      items: [{ guid: 'post', title, pubDate }],
    });
    store.feeds.recordFetched(A, post('First', T0), window(T0, '2026-10-01'));
    sweepAt(store, T31, '2025-12-03');

    const justBefore = '2026-12-02T23:59:55.000Z';
    const next = window(T31, '2026-11-03');
    expect(store.feeds.recordFetched(A, post('Second', justBefore), next)).toBe(1);
    expect(store.feeds.recordFetched(A, post('Edited', justBefore), next)).toBe(1);
    expect(store.items.forFeed(A, 5).map((item) => item.title)).toEqual(['Edited']);
  });

  it('take edits after they come back unchanged with a fresh date', () => {
    const store = setup();
    const post = (title: string, pubDate: string): ParsedFeed => ({
      items: [{ guid: 'post', title, pubDate }],
    });
    store.feeds.recordFetched(A, post('Same', T0), window(T0, '2026-10-01'));
    sweepAt(store, T31, '2025-12-03');

    const next = window(T31, '2026-11-03');
    store.feeds.recordFetched(A, post('Same', '2026-12-02T00:00:00.000Z'), next);
    store.feeds.recordFetched(A, post('Edited', T31), next);
    expect(store.items.forFeed(A, 5).map((item) => item.title)).toEqual(['Edited']);
  });

  it('stay remembered while the feed keeps carrying them', () => {
    const store = setup();
    store.feeds.recordFetched(A, undated, window(T0, '2026-10-01'));
    sweepAt(store, T31, '2025-12-03');
    store.feeds.recordFetched(A, undated, window('2027-12-01T00:00:00.000Z', '2027-11-01'));
    sweepAt(store, '2027-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z');

    const later = window('2027-12-05T00:00:00.000Z', '2027-11-05');
    expect(store.feeds.recordFetched(A, undated, later)).toBe(0);
  });

  it('are forgotten a year after the feed last carried them', () => {
    const store = setup();
    store.feeds.recordFetched(A, undated, window(T0, '2026-10-01'));
    sweepAt(store, T31, '2025-12-03');
    sweepAt(store, '2027-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z');

    const back = window('2027-12-05T00:00:00.000Z', '2027-11-05');
    expect(store.feeds.recordFetched(A, undated, back)).toBe(1);
  });
});
