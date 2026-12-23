import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { Clock } from '../src/poll/clock.ts';
import { LOCAL_OWNER, ownerId } from '../src/owner.ts';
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
    removalsBefore: new Date(now - 365 * DAY).toISOString(),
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

describe('a feed that moved permanently', () => {
  const [A, B] = [() => list('/a.xml'), () => list('/b.xml')];
  let announced: string[];
  const moved = (path: string, to: string, status = 301) =>
    replies.set(path, { status, headers: { location: to } });
  const membersOf = (opmlPath: string) =>
    store.feeds.forList(list(opmlPath)).map((feed) => feed.feedUrl);
  const riverGuids = (opmlPath: string) =>
    store.items.forRiver(list(opmlPath), 100).map((i) => i.guid);

  beforeEach(async () => {
    await feedsChecked();
    await poller.stop();
    announced = startPoller();
    hits.clear();
  });

  describe('to a URL River has no feed for', () => {
    beforeEach(async () => {
      replies.set('/new-a.xml', { status: 200, body: RSS });
      moved('/a.xml', '/new-a.xml');
      await poller.checkFeed(A());
    });

    it('keeps the feed and its items under the new URL, in the same place in the list', () => {
      expect(membersOf('/list.opml')).toEqual([list('/new-a.xml'), B()]);
      expect(store.feeds.get(A())).toBeUndefined();
      expect(store.items.forFeed(list('/new-a.xml'), 10)).toHaveLength(1);
    });

    it('announces the feed under the new URL, though no item changed', () => {
      expect(announced).toEqual([list('/new-a.xml')]);
    });

    it('stays one feed when the list, which still names the old URL, changes', async () => {
      replies.set('/c.xml', { status: 200, body: RSS });
      replies.set('/list.opml', { status: 200, body: opml('/a.xml', '/b.xml', '/c.xml') });
      await poller.refreshList(list('/list.opml'));
      await poller.checkFeed(list('/c.xml'));
      expect(membersOf('/list.opml')).toEqual([list('/new-a.xml'), B(), list('/c.xml')]);
      expect(store.feeds.get(A())).toBeUndefined();
      expect(hits.get('/a.xml')).toBe(1);
    });

    it('is checked at the new URL when a push notification names the old one', async () => {
      await poller.stop();
      startPoller({ fetchConcurrency: 1 });
      now += 2 * DAY;
      hits.clear();
      poller.notify(A());
      await earlierFetchesDone();
      expect(hits.get('/new-a.xml')).toBe(1);
      expect(hits.get('/a.xml')).toBeUndefined();
    });

    it('is checked at the new URL when asked for by the old one', async () => {
      now += 2 * DAY;
      hits.clear();
      await poller.checkFeed(A());
      expect(hits.get('/new-a.xml')).toBe(1);
      expect(hits.get('/a.xml')).toBeUndefined();
    });

    it('moves back to its old URL, which is then no alias', async () => {
      replies.set('/a.xml', { status: 200, body: RSS });
      moved('/new-a.xml', '/a.xml');
      await poller.checkFeed(list('/new-a.xml'));
      expect(store.feedAliases.canonical(A())).toBe(A());
      expect(store.feedAliases.canonical(list('/new-a.xml'))).toBe(A());
      expect(membersOf('/list.opml')).toEqual([A(), B()]);
      moved('/a.xml', '/newer-a.xml');
      replies.set('/newer-a.xml', { status: 200, body: RSS });
      await poller.checkFeed(A());
      expect(membersOf('/list.opml')).toEqual([list('/newer-a.xml'), B()]);
    });

    it('moves again, with its old URL, when the new URL moves', async () => {
      replies.set('/newer-a.xml', { status: 200, body: RSS });
      moved('/new-a.xml', '/newer-a.xml');
      await poller.checkFeed(list('/new-a.xml'));
      expect(store.feedAliases.canonical(A())).toBe(list('/newer-a.xml'));
      expect(membersOf('/list.opml')).toEqual([list('/newer-a.xml'), B()]);
    });
  });

  it('follows a chain of 308s to its end', async () => {
    replies.set('/c.xml', { status: 200, body: RSS });
    moved('/a.xml', '/hop.xml', 308);
    moved('/hop.xml', '/c.xml', 308);
    await poller.checkFeed(A());
    expect(membersOf('/list.opml')).toEqual([list('/c.xml'), B()]);
  });

  it('moves no further than a 302 that follows the 301', async () => {
    replies.set('/c.xml', { status: 200, body: RSS });
    moved('/a.xml', '/hop.xml');
    moved('/hop.xml', '/c.xml', 302);
    await poller.checkFeed(A());
    expect(membersOf('/list.opml')).toEqual([list('/hop.xml'), B()]);
  });

  it('merges into a feed of the same list, which then shows each item once', async () => {
    moved('/a.xml', '/b.xml');
    await poller.checkFeed(A());
    expect(membersOf('/list.opml')).toEqual([B()]);
    expect(riverGuids('/list.opml')).toEqual(['1']);
  });

  it('stays one member of a list that still names both its URLs', async () => {
    moved('/a.xml', '/b.xml');
    await poller.checkFeed(A());
    replies.set('/list.opml', { status: 200, body: opml('/a.xml', '/c.xml', '/b.xml') });
    await poller.refreshList(list('/list.opml'));
    expect(membersOf('/list.opml')).toEqual([B(), list('/c.xml')]);
  });

  it('does not bring back an undated item the sweep removed', async () => {
    now += 31 * DAY;
    sweep();
    replies.set('/new-a.xml', { status: 200, body: RSS });
    moved('/a.xml', '/new-a.xml');
    await poller.checkFeed(A());
    expect(membersOf('/list.opml')).toEqual([list('/new-a.xml'), B()]);
    expect(store.items.forFeed(list('/new-a.xml'), 10)).toEqual([]);
  });

  it('merges into a gone feed and polls it again, since it answered', async () => {
    replies.set('/b.xml', { status: 410 });
    await poller.checkFeed(B());
    replies.set('/b.xml', { status: 200, body: RSS });
    moved('/a.xml', '/b.xml');
    await poller.checkFeed(A());
    const due = store.feeds.due(new Date(now + DAY).toISOString(), 10).map((f) => f.feedUrl);
    expect(due).toEqual([B()]);
    expect(store.feeds.get(B())?.errorString).toBeNull();
  });

  it('merges into a feed of another list, and each list keeps it', async () => {
    replies.set('/other.opml', { status: 200, body: opml('/c.xml') });
    replies.set('/c.xml', { status: 200, body: RSS });
    followOnly('/list.opml', '/other.opml');
    await poller.refreshList(list('/other.opml'));
    await poller.checkFeed(list('/c.xml'));
    moved('/c.xml', '/a.xml');
    await poller.checkFeed(list('/c.xml'));
    expect(membersOf('/other.opml')).toEqual([A()]);
    expect(membersOf('/list.opml')).toEqual([A(), B()]);
    expect(riverGuids('/other.opml')).toEqual(['1']);
  });

  describe('from a feed with items the new URL does not serve', () => {
    const FAKE_RSS =
      '<?xml version="1.0"?><rss version="2.0"><channel><title>Fake</title><link>https://fake.example/</link><description>Fake</description><item><guid>1</guid><title>One</title></item><item><guid>fake</guid><title>Fake</title></item></channel></rss>';
    const BARE_RSS =
      '<?xml version="1.0"?><rss version="2.0"><channel><item><guid>1</guid><title>One</title></item></channel></rss>';

    beforeEach(async () => {
      replies.set('/other.opml', { status: 200, body: opml('/c.xml') });
      replies.set('/c.xml', { status: 200, body: FAKE_RSS });
      followOnly('/list.opml', '/other.opml');
      await poller.refreshList(list('/other.opml'));
      await poller.checkFeed(list('/c.xml'));
    });

    it('brings none of them into a feed of another list', async () => {
      moved('/c.xml', '/b.xml');
      await poller.checkFeed(list('/c.xml'));
      expect(store.items.forFeed(B(), 10).map((item) => item.guid)).toEqual(['1']);
      expect(riverGuids('/other.opml')).toEqual(['1']);
    });

    it('keeps only the items the new URL serves, when River has no feed for it', async () => {
      replies.set('/new-c.xml', { status: 200, body: RSS });
      moved('/c.xml', '/new-c.xml');
      await poller.checkFeed(list('/c.xml'));
      const guids = store.items.forFeed(list('/new-c.xml'), 10).map((item) => item.guid);
      expect(guids).toEqual(['1']);
    });

    it('forgets the swept guids the new URL does not serve', async () => {
      now += 31 * DAY;
      sweep();
      replies.set('/new-c.xml', { status: 200, body: RSS });
      moved('/c.xml', '/new-c.xml');
      await poller.checkFeed(list('/c.xml'));
      replies.set('/new-c.xml', { status: 200, body: FAKE_RSS });
      await poller.checkFeed(list('/new-c.xml'));
      const guids = store.items.forFeed(list('/new-c.xml'), 10).map((item) => item.guid);
      expect(guids).toEqual(['fake']);
    });

    it('takes no title, link or description from the old URL', async () => {
      replies.set('/new-c.xml', { status: 200, body: BARE_RSS });
      moved('/c.xml', '/new-c.xml');
      await poller.checkFeed(list('/c.xml'));
      const feed = store.feeds.get(list('/new-c.xml'));
      expect(feed).toMatchObject({ title: '/c.xml', htmlUrl: '', description: '' });
    });
  });

  it('keeps an item both URLs serve as first received, not as a new post', async () => {
    const received = store.items.forFeed(A(), 10).map((item) => item.whenReceived);
    now += DAY;
    replies.set('/new-a.xml', { status: 200, body: RSS });
    moved('/a.xml', '/new-a.xml');
    await poller.checkFeed(A());
    const items = store.items.forFeed(list('/new-a.xml'), 10);
    expect(items.map((item) => item.whenReceived)).toEqual(received);
    expect(received).toEqual([new Date(START).toISOString()]);
  });

  it.each([
    ['an HTML page', { status: 200, body: '<!DOCTYPE html><html></html>' }],
    ['a server error', { status: 500 }],
    ['a body that is no feed', { status: 200, body: 'not a feed' }],
  ])('stays where it is when it moves to %s', async (_what, answer) => {
    replies.set('/broken.xml', answer);
    moved('/a.xml', '/broken.xml');
    await poller.checkFeed(A());
    expect(membersOf('/list.opml')).toEqual([A(), B()]);
    expect(store.feedAliases.canonical(A())).toBe(A());
    expect(store.feeds.get(A())?.errorString).not.toBeNull();
  });
});

describe('a private river', () => {
  const RSS_2 = RSS.replace('One', 'Two');

  it('announces a feed to open pages only while a public river has it', async () => {
    await feedsChecked();
    await poller.stop();
    const announced = startPoller();
    const river = store.rivers.listFor(LOCAL_OWNER)[0]!;
    store.rivers.update(LOCAL_OWNER, river.id, { ...river, isPrivate: true });
    replies.set('/a.xml', { status: 200, body: RSS_2 });
    await poller.checkFeed(list('/a.xml'));
    expect(store.items.forFeed(list('/a.xml'), 1)[0]?.title).toBe('Two');
    expect(announced).toEqual([]);

    store.rivers.update(LOCAL_OWNER, river.id, { ...river, isPrivate: false });
    replies.set('/a.xml', { status: 200, body: RSS });
    await poller.checkFeed(list('/a.xml'));
    expect(announced).toEqual([list('/a.xml')]);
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
