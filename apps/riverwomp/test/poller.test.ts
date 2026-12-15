import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { Clock } from '../src/poll/clock.ts';
import { ownerId } from '../src/owner.ts';
import { Poller } from '../src/poll/poller.ts';
import type { FeedRecord } from '../src/types.ts';
import { closeConnections } from './support/close-connections.ts';
import { follow } from './support/follow.ts';
import { openConfig } from './support/config.ts';

type Reply =
  { status: number; body?: string; etag?: string; headers?: Record<string, string> } | 'hang';

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const START = Date.parse('2026-11-01T00:00:00.000Z');

let server: Server;
let base: string;
let replies: Map<string, Reply>;
let hits: Map<string, number>;
let now: number;
let store: Store;
let poller: Poller;

const opml = (...feeds: string[]) =>
  `<?xml version="1.0"?><opml version="2.0"><head><title>L</title></head><body>${feeds
    .map((f) => `<outline text="${f}" xmlUrl="${base}${f}"/>`)
    .join('')}</body></opml>`;
const RSS =
  '<?xml version="1.0"?><rss version="2.0"><channel><title>F</title><item><guid>1</guid><title>One</title></item></channel></rss>';

/** A reply with an `etag` is a 304 to a request that sends that etag back. */
function reply(res: ServerResponse, answer: Reply | undefined, sent?: string): void {
  if (answer === 'hang') return;
  const { status, body, etag, headers } = answer ?? { status: 404 };
  if (etag === undefined) {
    res.writeHead(status, { 'content-type': 'application/xml', ...headers }).end(body);
  } else if (etag === sent) {
    res.writeHead(304, { etag }).end();
  } else {
    res.writeHead(status, { 'content-type': 'application/xml', etag }).end(body);
  }
}

/** Returns the feeds announced as updated from here on. */
function startPoller(config: Partial<ReturnType<typeof openConfig>> = {}): string[] {
  const announced: string[] = [];
  const ctx = {
    store,
    config: { ...openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }), ...config },
    onFeedUpdated: (feed: FeedRecord) => announced.push(feed.feedUrl),
    push: {
      routes: undefined as never,
      syncList: async () => {},
      syncFeed: async () => {},
      drop: async () => {},
      renewDue: async () => {},
    },
    clock: new Clock(() => new Date(now)),
    log: () => {},
  };
  poller = new Poller(ctx);
  return announced;
}

const list = (path: string) => `${base}${path}`;
/** The checks the list's first refresh started, joined if still running. */
const feedsChecked = () =>
  Promise.all(['/a.xml', '/b.xml'].map((feed) => poller.checkFeed(list(feed))));
/**
 * With one fetch at a time, every fetch started before this one has finished when it
 * does, since the poller hands out its slots in turn.
 */
const earlierFetchesDone = () => poller.checkFeed(list('/sentinel.xml'));
const listsDueBy = (offsetMs: number) => store.lists.due(new Date(now + offsetMs).toISOString());
/** Changes the rivers to name these lists, as the app does when someone edits one. */
const followOnly = (...paths: string[]) => {
  follow(store, paths.map(list));
  poller.syncLists();
};
const sweep = () =>
  store.sweep({
    now: new Date(now).toISOString(),
    itemsBefore: new Date(now - 30 * DAY).toISOString(),
    feedsBefore: new Date(now - 30 * DAY).toISOString(),
    tombstonesBefore: new Date(now - 365 * DAY).toISOString(),
  });

beforeEach(async () => {
  replies = new Map();
  hits = new Map();
  server = createServer((req, res) => {
    hits.set(req.url ?? '', (hits.get(req.url ?? '') ?? 0) + 1);
    reply(res, replies.get(req.url ?? ''), req.headers['if-none-match']);
  });
  closeConnections(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  now = START;
  store = openStore(':memory:');
  replies.set('/list.opml', { status: 200, body: opml('/a.xml', '/b.xml') });
  replies.set('/a.xml', { status: 200, body: RSS });
  replies.set('/b.xml', { status: 200, body: RSS });
  startPoller();
  followOnly('/list.opml');
  await poller.refreshList(list('/list.opml'));
});

afterEach(async () => {
  await poller.stop();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  store.close();
});

describe('feed retention across 304s', () => {
  async function quietMonth(): Promise<void> {
    replies.set('/list.opml', { status: 304 });
    for (let day = 0; day < 40; day += 5) {
      now += 5 * DAY;
      await poller.refreshList(list('/list.opml'));
    }
  }

  it('keeps a member removed after a month of 304s for the retention period', async () => {
    await quietMonth();
    replies.set('/list.opml', { status: 200, body: opml('/a.xml') });
    await poller.refreshList(list('/list.opml'));
    now += 1 * DAY;
    sweep();
    expect(store.feeds.get(list('/b.xml'))).toBeDefined();
  });

  it('keeps the feeds of a list no river names any more for the retention period', async () => {
    await quietMonth();
    followOnly();
    now += 1 * DAY;
    sweep();
    expect(store.feeds.get(list('/a.xml'))).toBeDefined();
  });
});

describe('push notifications', () => {
  beforeEach(async () => {
    await feedsChecked();
    await poller.stop();
    startPoller({ fetchConcurrency: 1 });
    hits.clear();
  });

  it('fetch a feed at most once per cooldown, however many arrive', async () => {
    const feed = list('/a.xml');
    for (let i = 0; i < 10; i++) poller.notify(feed);
    await earlierFetchesDone();
    expect(hits.get('/a.xml') ?? 0).toBe(0);
    now += 61 * SECOND;
    for (let i = 0; i < 10; i++) poller.notify(feed);
    await earlierFetchesDone();
    expect(hits.get('/a.xml')).toBe(1);
  });

  it('schedule a feed notified inside the cooldown for when it ends', () => {
    const feed = list('/a.xml');
    poller.notify(feed);
    const dueBy = (offsetMs: number) =>
      store.feeds.due(new Date(now + offsetMs).toISOString(), 10).map((d) => d.feedUrl);
    expect(dueBy(30 * SECOND)).not.toContain(feed);
    expect(dueBy(61 * SECOND)).toContain(feed);
  });

  it('fetch a list at most once per cooldown', async () => {
    for (let i = 0; i < 10; i++) poller.notify(list('/list.opml'));
    await earlierFetchesDone();
    expect(hits.get('/list.opml') ?? 0).toBe(0);
    now += 61 * SECOND;
    for (let i = 0; i < 10; i++) poller.notify(list('/list.opml'));
    await earlierFetchesDone();
    expect(hits.get('/list.opml')).toBe(1);
  });

  it('schedule a list notified inside the cooldown for when it ends', () => {
    poller.notify(list('/list.opml'));
    expect(listsDueBy(30 * SECOND)).toEqual([]);
    expect(listsDueBy(61 * SECOND)).toEqual([list('/list.opml')]);
  });
});

describe('a list', () => {
  const TTL = openConfig({}).opmlTtlMs;

  it('is due again after the OPML TTL, and not before', () => {
    expect(listsDueBy(TTL - SECOND)).toEqual([]);
    expect(listsDueBy(TTL)).toEqual([list('/list.opml')]);
  });

  describe('when someone follows another list', () => {
    beforeEach(async () => {
      await feedsChecked();
      await poller.stop();
      startPoller({ fetchConcurrency: 1 });
      hits.clear();
      replies.set('/new.opml', { status: 200, body: opml() });
      followOnly('/list.opml', '/new.opml');
      await earlierFetchesDone();
    });

    it('fetches the new one at once and leaves the schedule of the others alone', () => {
      expect(hits.get('/new.opml')).toBe(1);
      expect(hits.get('/list.opml')).toBeUndefined();
      expect(listsDueBy(TTL - SECOND)).toEqual([]);
      expect(listsDueBy(TTL)).toContain(list('/list.opml'));
    });

    it('fetches neither again when a river changes and the lists do not', async () => {
      hits.clear();
      poller.syncLists();
      await earlierFetchesDone();
      expect([...hits.keys()]).toEqual([]);
    });
  });

  it('is still polled while one of the two people who follow it does', () => {
    const bob = ownerId('bob');
    follow(store, [list('/list.opml')], bob);
    followOnly();
    expect(listsDueBy(TTL)).toEqual([list('/list.opml')]);
    expect(store.lists.feedUrls(list('/list.opml'))).toHaveLength(2);
    follow(store, [], bob);
    poller.syncLists();
    expect(listsDueBy(TTL)).toEqual([]);
  });
});

describe('a feed that fails', () => {
  const HOUR = 60 * 60 * SECOND;
  const dueAt = (offset: number) =>
    store.feeds.due(new Date(now + offset).toISOString(), 10).map((f) => f.feedUrl);

  it('is tried again after the backoff when the server names no wait', async () => {
    replies.set('/a.xml', { status: 429 });
    await poller.checkFeed(list('/a.xml'));
    expect(dueAt(HOUR)).toContain(list('/a.xml'));
  });

  it('waits as long as its Retry-After asks, not the shorter backoff', async () => {
    replies.set('/a.xml', { status: 429, headers: { 'retry-after': String(3 * 3600) } });
    await poller.checkFeed(list('/a.xml'));
    expect(dueAt(3 * HOUR - SECOND)).not.toContain(list('/a.xml'));
    expect(dueAt(3 * HOUR)).toContain(list('/a.xml'));
  });

  it('waits no longer than the backoff cap, whatever Retry-After asks', async () => {
    replies.set('/a.xml', {
      status: 503,
      headers: { 'retry-after': String(30 * 24 * 3600) },
    });
    await poller.checkFeed(list('/a.xml'));
    expect(dueAt(24 * HOUR)).toContain(list('/a.xml'));
  });
});

describe('a feed that answers 410 Gone', () => {
  const feed = () => list('/a.xml');
  const dueAt = (offset: number) =>
    store.feeds.due(new Date(now + offset).toISOString(), 10).map((f) => f.feedUrl);

  beforeEach(async () => {
    await feedsChecked();
    replies.set('/a.xml', { status: 410 });
    await poller.checkFeed(feed());
    hits.clear();
  });

  it('shows as gone, and keeps its items and its place in the list', () => {
    expect(store.feeds.get(feed())?.errorString).toBe('Gone (HTTP 410): no longer polled');
    expect(store.feeds.forList(list('/list.opml')).map((f) => f.feedUrl)).toContain(feed());
    expect(store.items.forFeed(feed(), 10)).toHaveLength(1);
  });

  it('is never due again, however long passes', () => {
    expect(dueAt(365 * DAY)).not.toContain(feed());
    expect(dueAt(365 * DAY)).toContain(list('/b.xml'));
  });

  it('is not fetched again by a push notification or a direct check', async () => {
    now += 2 * DAY;
    poller.notify(feed());
    await poller.checkFeed(feed());
    expect(hits.get('/a.xml')).toBeUndefined();
  });
});

describe.each([403, 404])('a feed that answers %i', (status) => {
  it('backs off and is tried again', async () => {
    await feedsChecked();
    replies.set('/a.xml', { status });
    await poller.checkFeed(list('/a.xml'));
    const due = store.feeds.due(new Date(now + DAY).toISOString(), 10).map((f) => f.feedUrl);
    expect(due).toContain(list('/a.xml'));
    expect(store.feeds.get(list('/a.xml'))?.errorString).toBe(`HTTP ${status}`);
  });
});

describe('stop', () => {
  it('aborts running fetches, drops queued ones, and records no error', async () => {
    await feedsChecked();
    replies.set('/hang.opml', 'hang');
    replies.set('/queued.opml', { status: 200, body: opml() });
    await poller.stop();
    startPoller({ fetchConcurrency: 1, fetchTimeoutMs: 30 * SECOND });
    followOnly('/hang.opml', '/queued.opml');
    await vi.waitFor(() => expect(hits.get('/hang.opml')).toBe(1), { timeout: 20_000 });

    await poller.stop();
    expect(hits.get('/queued.opml')).toBeUndefined();
    expect(store.lists.get(list('/hang.opml'))?.whenChecked).toBeNull();
  });
});
