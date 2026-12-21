import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { Clock } from '../src/poll/clock.ts';
import { Poller } from '../src/poll/poller.ts';
import type { Problem } from '../src/types.ts';
import { closeConnections } from './support/close-connections.ts';
import { openConfig } from './support/config.ts';
import { follow } from './support/follow.ts';
import { setup } from './support/http-app.ts';
import { responseHeaders, RSS, type Reply } from './support/include-server.ts';

const HOUR = 3_600_000;
const START = Date.parse('2026-11-01T00:00:00.000Z');

let server: Server;
let base: string;
let replies: Map<string, Reply & { location?: string }>;
let now: number;
let store: Store;
let poller: Poller;

const url = (path: string) => base + path;
const hoursIn = (hours: number) => new Date(START + hours * HOUR).toISOString();
const opml = (...outlines: string[]) =>
  `<opml version="2.0"><head/><body>${outlines.join('')}</body></opml>`;
const feed = (path: string) => `<outline text="F" xmlUrl="${url(path)}"/>`;
const include = (path: string) => `<outline text="I" type="include" url="${url(path)}"/>`;

const post = (body: string) =>
  setup({ store }).app.request('/api/problems', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

async function problemsAt(...urls: string[]): Promise<Problem[]> {
  const response = await post(JSON.stringify({ urls }));
  expect(response.status).toBe(200);
  return ((await response.json()) as { problems: Problem[] }).problems;
}

/** Runs `check` once an hour, `times` times. */
async function hourly(times: number, check: () => Promise<void>): Promise<void> {
  for (let i = 0; i < times; i++) {
    now += HOUR;
    await check();
  }
}

const checkFeed = (path: string) => () => poller.checkFeed(url(path));
const refresh = (path: string) => () => poller.refreshList(url(path));

function startPoller(config: Partial<ReturnType<typeof openConfig>> = {}): void {
  poller = new Poller({
    store,
    config: { ...openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }), ...config },
    onFeedUpdated: () => {},
    push: {
      routes: undefined as never,
      syncList: async () => {},
      syncFeed: async () => {},
      drop: async () => {},
      renewDue: async () => {},
    },
    clock: new Clock(() => new Date(now)),
    log: () => {},
  });
}

beforeEach(async () => {
  replies = new Map();
  server = closeConnections(
    createServer((req, res) => {
      const { status, body, etag, held, location } = replies.get(req.url ?? '') ?? { status: 404 };
      if (held) return;
      const unchanged = etag !== undefined && req.headers['if-none-match'] === etag;
      const headers = { ...responseHeaders(undefined, etag), ...(location && { location }) };
      res.writeHead(unchanged ? 304 : status, headers).end(unchanged ? undefined : body);
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  now = START;
  store = openStore(':memory:');
  startPoller();
  replies.set('/list.opml', { status: 200, body: opml(feed('/a.xml'), include('/inc.opml')) });
  replies.set('/inc.opml', { status: 200, body: opml(feed('/b.xml')), etag: '"i"' });
  replies.set('/a.xml', { status: 200, body: RSS, etag: '"a"' });
  replies.set('/b.xml', { status: 200, body: RSS });
  follow(store, [url('/list.opml')]);
  store.lists.sync([url('/list.opml')], hoursIn(0));
  await poller.refreshList(url('/list.opml'));
  await Promise.all(['/a.xml', '/b.xml'].map((path) => poller.checkFeed(url(path))));
});

afterEach(async () => {
  await poller.stop();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  store.close();
});

describe('the problems of a feed', () => {
  it('are none when it is healthy or unknown', async () => {
    expect(await problemsAt(url('/a.xml'), 'https://unknown.example/rss')).toEqual([]);
  });

  it('include a failure once it has lasted five checks, with when it began', async () => {
    replies.set('/a.xml', { status: 404 });
    await hourly(4, checkFeed('/a.xml'));
    expect(await problemsAt(url('/a.xml'))).toEqual([]);

    await hourly(1, checkFeed('/a.xml'));

    expect(await problemsAt(url('/a.xml'), url('/a.xml'))).toEqual([
      {
        url: url('/a.xml'),
        readAs: 'feed',
        kind: 'failing',
        error: 'HTTP 404',
        failures: 5,
        since: hoursIn(1),
      },
    ]);
  });

  it.each([
    ['a full answer', '"new"'],
    ['a 304', '"a"'],
  ])('are over after %s, and a later run has its own start', async (_, etag) => {
    replies.set('/a.xml', { status: 500 });
    await hourly(5, checkFeed('/a.xml'));
    replies.set('/a.xml', { status: 200, body: RSS, etag });
    await hourly(1, checkFeed('/a.xml'));
    expect(await problemsAt(url('/a.xml'))).toEqual([]);

    replies.set('/a.xml', { status: 500 });
    await hourly(5, checkFeed('/a.xml'));

    expect(await problemsAt(url('/a.xml'))).toMatchObject([{ failures: 5, since: hoursIn(7) }]);
  });

  it('include a 410 at once', async () => {
    replies.set('/a.xml', { status: 410 });
    await hourly(1, checkFeed('/a.xml'));
    expect(await problemsAt(url('/a.xml'))).toEqual([
      { url: url('/a.xml'), readAs: 'feed', kind: 'gone', since: hoursIn(1) },
    ]);
  });

  it('name the new address of one that moved, though it is healthy there', async () => {
    replies.set('/a.xml', { status: 301, location: '/new.xml' });
    replies.set('/new.xml', { status: 200, body: RSS });
    await hourly(1, checkFeed('/a.xml'));
    expect(await problemsAt(url('/a.xml'), url('/new.xml'))).toEqual([
      { url: url('/a.xml'), readAs: 'feed', kind: 'moved', movedTo: url('/new.xml') },
    ]);
  });

  it('are only that it is gone, when it moved and then went', async () => {
    replies.set('/a.xml', { status: 301, location: '/new.xml' });
    replies.set('/new.xml', { status: 200, body: RSS });
    await hourly(1, checkFeed('/a.xml'));
    replies.set('/new.xml', { status: 410 });
    await hourly(1, checkFeed('/new.xml'));
    expect(await problemsAt(url('/a.xml'))).toMatchObject([{ kind: 'gone' }]);
  });

  it('do not include an address that River only reads without its character references', async () => {
    const [written, decoded] = ['https://c.example/?a=1&#038;b=2', 'https://c.example/?a=1&b=2'];
    replies.set('/list.opml', {
      status: 200,
      body: opml(`<outline xmlUrl="${written.replaceAll('&', '&amp;')}"/>`),
    });
    await poller.refreshList(url('/list.opml'));
    store.feedAliases.move(written, decoded, new Set());
    expect(await problemsAt(written)).toEqual([]);

    store.feedAliases.move(decoded, 'https://d.example/rss', new Set());

    expect(await problemsAt(written)).toMatchObject([{ movedTo: 'https://d.example/rss' }]);
  });

  it('are not known any more once no list names it, since it is not checked', async () => {
    replies.set('/a.xml', { status: 404 });
    await hourly(5, checkFeed('/a.xml'));
    replies.set('/list.opml', { status: 200, body: opml(feed('/b.xml')) });
    await poller.refreshList(url('/list.opml'));
    expect(await problemsAt(url('/a.xml'))).toEqual([]);
  });
});

describe('the problems of a list', () => {
  it('include an include that fails, though its last good copy still serves', async () => {
    replies.set('/inc.opml', { status: 200, body: RSS });
    await hourly(5, refresh('/list.opml'));
    expect(store.lists.feedUrls(url('/list.opml'))).toContain(url('/b.xml'));
    expect(await problemsAt(url('/inc.opml'))).toEqual([
      {
        url: url('/inc.opml'),
        readAs: 'list',
        kind: 'failing',
        error: expect.stringMatching(/^Not OPML/),
        failures: 5,
        since: hoursIn(1),
      },
    ]);
  });

  it('are none for the failures of the feeds in it', async () => {
    replies.set('/b.xml', { status: 404 });
    await hourly(5, checkFeed('/b.xml'));
    expect(await problemsAt(url('/inc.opml'), url('/list.opml'))).toEqual([]);
  });

  it('are over after a 304, and a later run has its own start', async () => {
    const healthy = replies.get('/inc.opml')!;
    replies.set('/inc.opml', { status: 500 });
    await hourly(5, refresh('/list.opml'));
    replies.set('/inc.opml', healthy);
    await hourly(1, refresh('/list.opml'));
    expect(await problemsAt(url('/inc.opml'))).toEqual([]);

    replies.set('/inc.opml', { status: 500 });
    await hourly(5, refresh('/list.opml'));

    expect(await problemsAt(url('/inc.opml'))).toMatchObject([{ failures: 5, since: hoursIn(7) }]);
  });

  it('include a list that a river names itself', async () => {
    const healthy = replies.get('/list.opml')!;
    replies.set('/list.opml', { status: 503 });
    await hourly(5, refresh('/list.opml'));
    expect(await problemsAt(url('/list.opml'))).toMatchObject([
      { readAs: 'list', kind: 'failing', error: 'HTTP 503', since: hoursIn(1) },
    ]);
    replies.set('/list.opml', healthy);
    await hourly(1, refresh('/list.opml'));
    expect(await problemsAt(url('/list.opml'))).toEqual([]);
  });

  it('include a 410 at once', async () => {
    replies.set('/inc.opml', { status: 410 });
    await hourly(1, refresh('/list.opml'));
    expect(await problemsAt(url('/inc.opml'))).toEqual([
      { url: url('/inc.opml'), readAs: 'list', kind: 'gone', since: hoursIn(1) },
    ]);
  });

  it('follow the newest check, when several lists include it', async () => {
    replies.set('/other.opml', { status: 200, body: opml(include('/inc.opml')) });
    const healthy = replies.get('/inc.opml')!;
    replies.set('/inc.opml', { status: 500 });
    await hourly(5, refresh('/list.opml'));
    follow(store, [url('/list.opml'), url('/other.opml')]);
    store.lists.sync([url('/list.opml'), url('/other.opml')], hoursIn(5));

    await hourly(1, refresh('/other.opml'));
    expect(await problemsAt(url('/inc.opml'))).toMatchObject([{ failures: 5, since: hoursIn(1) }]);

    replies.set('/inc.opml', healthy);
    await hourly(1, refresh('/other.opml'));
    expect(await problemsAt(url('/inc.opml'))).toEqual([]);
  });

  it('do not include that a list check ran out of time before reading it', async () => {
    await poller.stop();
    startPoller({ listCheckMs: 30 });
    replies.set('/inc.opml', { status: 200, held: true });
    await hourly(6, refresh('/list.opml'));
    expect(await problemsAt(url('/inc.opml'))).toEqual([]);
  });
});

it('tells the problems of one address as a feed and as a list apart', async () => {
  replies.set('/both.opml', { status: 200, body: opml(feed('/a.xml')) });
  replies.set('/list.opml', {
    status: 200,
    body: opml(feed('/both.opml'), include('/both.opml')),
  });
  await poller.refreshList(url('/list.opml'));
  await hourly(5, checkFeed('/both.opml'));
  expect(await problemsAt(url('/both.opml'))).toMatchObject([{ readAs: 'feed', kind: 'failing' }]);
});

describe('a request for problems', () => {
  it.each(['', 'nonsense', '[]', '{}', '{"urls":"https://a.example/"}', '{"urls":[1]}'])(
    'is refused when its body is %j',
    async (body) => {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toHaveProperty('message');
    },
  );

  it('is refused when it names too many addresses, or is too long', async () => {
    const urls = (count: number, length: number) =>
      JSON.stringify({ urls: Array.from({ length: count }, () => 'x'.repeat(length)) });
    expect((await post(urls(6_000, 10))).status).toBe(200);
    for (const body of [urls(6_001, 10), urls(300, 8_000)]) {
      const response = await post(body);
      expect(response.status).toBe(413);
      expect(await response.json()).toHaveProperty('message');
    }
  });
});
