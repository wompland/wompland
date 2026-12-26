import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isPrivateAddress } from '@wompland/outbound';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { createApp } from '../src/http/app.ts';
import { MAX_INCLUDES } from '../src/parse/includes.ts';
import { Clock } from '../src/poll/clock.ts';
import { Poller } from '../src/poll/poller.ts';
import { closeConnections } from './support/close-connections.ts';
import { responseHeaders, RSS, type Reply } from './support/include-server.ts';
import { follow } from './support/follow.ts';
import { openConfig } from './support/config.ts';

/**
 * The test server listens on 127.0.0.1, so that one address is let through. Every
 * other private address is refused, as in production.
 */
vi.mock('@wompland/outbound', async (importOriginal) => {
  const real = await importOriginal<typeof import('@wompland/outbound')>();
  const fetch = real.createOutboundFetch((ip) => ip !== '127.0.0.1' && isPrivateAddress(ip));
  return { ...real, outboundFetchFor: () => fetch };
});

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;
const START = Date.parse('2026-11-01T00:00:00.000Z');
let server: Server;
let base: string;
let replies: Map<string, Reply>;
/** Full responses (not 304s) served per path. */
let served: Map<string, number>;
let hits: Map<string, number>;
let arrivals: Map<string, () => void>;
let logged: string[];
let now: number;
let store: Store;
let poller: Poller;
let held: (() => void)[];

/** Answers the held requests. */
function release(): void {
  for (const answerHeld of held.splice(0)) answerHeld();
}

/** Resolves when the server next receives a request for `path`. */
function arrival(path: string): Promise<void> {
  return new Promise((resolve) => arrivals.set(path, resolve));
}

const url = (path: string) => `${base}${path}`;
const feed = (name: string) => `<outline text="${name}" xmlUrl="${url(`/${name}.xml`)}"/>`;
const include = (path: string) => `<outline text="inc" type="include" url="${url(path)}"/>`;
const opml = (...outlines: string[]) =>
  `<?xml version="1.0"?><opml version="2.0"><head><title>L</title></head><body>${outlines.join('')}</body></opml>`;
const members = (list = '/list.opml') =>
  store.lists.feedUrls(url(list)).map((u) => u.slice(base.length + 1, -'.xml'.length));
const refresh = (list = '/list.opml') => poller.refreshList(url(list));
const includeRow = (path: string) =>
  store.includes.get({ opmlUrl: url('/list.opml'), includeUrl: url(path) });

function serve(path: string, reply: Reply): void {
  replies.set(path, reply);
}

/** A reply with an `etag` is a 304 to a request that sends that etag back. */
function respond(req: IncomingMessage, res: ServerResponse): void {
  const path = req.url ?? '';
  hits.set(path, (hits.get(path) ?? 0) + 1);
  arrivals.get(path)?.();
  arrivals.delete(path);
  const reply = replies.get(path) ?? { status: 404 };
  if (reply.held) held.push(() => answer(req, res, reply));
  else answer(req, res, reply);
}

function answer(req: IncomingMessage, res: ServerResponse, reply: Reply): void {
  const path = req.url ?? '';
  const { status, body, etag, type } = reply;
  if (etag !== undefined && req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, connection: 'close' }).end();
    return;
  }
  served.set(path, (served.get(path) ?? 0) + 1);
  res.writeHead(status, responseHeaders(type, etag)).end(body);
}

beforeEach(async () => {
  replies = new Map();
  served = new Map();
  hits = new Map();
  arrivals = new Map();
  logged = [];
  held = [];
  server = closeConnections(createServer(respond));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['a', 'b', 'c', 'd', 'e']) serve(`/${name}.xml`, { status: 200, body: RSS });
  now = START;
  store = openStore(':memory:');
  follow(store, [url('/list.opml')]);
  startPoller();
  store.lists.sync([url('/list.opml')], new Date(now).toISOString());
});

afterEach(async () => {
  release();
  await poller.stop();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  store.close();
});

function startPoller(config: Partial<ReturnType<typeof openConfig>> = {}): void {
  const ctx = {
    store,
    config: { ...openConfig({}), ...config },
    onFeedUpdated: () => {},
    push: {
      routes: undefined as never,
      syncList: async () => {},
      syncFeed: async () => {},
      drop: async () => {},
      renewDue: async () => {},
    },
    clock: new Clock(() => new Date(now)),
    log: (msg: string) => logged.push(msg),
  };
  poller = new Poller(ctx);
}

describe('a list with includes', () => {
  it('serves the feeds of an OPML file it links to, and fetches no other link', async () => {
    const link = (path: string) => `<outline text="l" type="link" url="${url(path)}"/>`;
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), link('/linked.opml'), link('/page.html')),
    });
    serve('/linked.opml', { status: 200, body: opml(feed('b')) });
    await refresh();
    expect(members()).toEqual(['a', 'b']);
    expect(hits.has('/page.html')).toBe(false);
  });

  it('shows each included list as a folder, and follows its own title when it has no other', async () => {
    const titled = (title: string) => opml(feed('b')).replace('<title>L<', `<title>${title}<`);
    const untitled = `<outline type="include" url="${url('/two.opml')}"/>`;
    const body = opml(feed('a'), include('/one.opml'), untitled);
    serve('/list.opml', { status: 200, body, etag: '"1"' });
    serve('/one.opml', { status: 200, body: opml(feed('c')) });
    serve('/two.opml', { status: 200, body: titled('Two') });
    const folders = () => store.lists.folders(url('/list.opml')).map(({ title }) => title);
    await refresh();
    expect(folders()).toEqual(['inc', 'Two']);
    serve('/two.opml', { status: 200, body: titled('Renamed') });
    await refresh();
    expect(served.get('/list.opml')).toBe(1);
    expect(folders()).toEqual(['inc', 'Renamed']);
  });

  it('serves the included feeds in place, through the blogroll API', async () => {
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), include('/inc.opml'), feed('d')),
    });
    serve('/inc.opml', {
      status: 200,
      body: opml(feed('b'), include('/deep.opml'), feed('a')),
    });
    serve('/deep.opml', { status: 200, body: opml(feed('c')) });
    await refresh();
    expect(members()).toEqual(['a', 'b', 'c', 'd']);

    const { app } = createApp({
      store,
      config: openConfig({}),
      push: { routes: new Hono() } as never,
      syncLists: () => {},
      readList: () => Promise.resolve(),
      readNewFeed: () => Promise.resolve(),
      listChanged: () => {},
    });
    const response = await app.request(
      `/getfeedlistfromopml?url=${encodeURIComponent(url('/list.opml'))}`,
    );
    const body = (await response.json()) as { feedlist: { feedUrl: string }[] };
    expect(body.feedlist.map((f) => f.feedUrl).sort()).toEqual(
      ['a', 'b', 'c', 'd'].map((n) => url(`/${n}.xml`)),
    );
  });

  it('fetches each document once when lists include each other', async () => {
    serve('/list.opml', { status: 200, body: opml(feed('a'), include('/b.opml')) });
    serve('/b.opml', {
      status: 200,
      body: opml(feed('b'), include('/list.opml'), include('/b.opml')),
    });
    await refresh();
    expect(members()).toEqual(['a', 'b']);
    expect(hits.get('/list.opml')).toBe(1);
    expect(hits.get('/b.opml')).toBe(1);
    expect(logged).toContain(
      `list ${url('/list.opml')}: include ${url('/list.opml')} skipped: already included`,
    );
  });

  it('stops three levels of include below the list', async () => {
    serve('/list.opml', { status: 200, body: opml(include('/1.opml')) });
    for (const n of [1, 2, 3, 4])
      serve(`/${n}.opml`, {
        status: 200,
        body: opml(feed('abcd'[n - 1]!), include(`/${n + 1}.opml`)),
      });
    await refresh();
    expect(members()).toEqual(['a', 'b', 'c']);
    expect(hits.get('/4.opml')).toBeUndefined();
    expect(logged.some((line) => line.endsWith('/4.opml skipped: too deep'))).toBe(true);
  });

  it('re-downloads nothing unchanged, and still checks includes when the list is a 304', async () => {
    serve('/list.opml', {
      status: 200,
      etag: '"l1"',
      body: opml(feed('a'), include('/inc.opml')),
    });
    serve('/inc.opml', { status: 200, etag: '"i1"', body: opml(feed('b')) });
    await refresh();
    now += DAY;
    await refresh();
    expect(hits.get('/inc.opml')).toBe(2);
    expect(served.get('/inc.opml')).toBe(1);
    expect(served.get('/list.opml')).toBe(1);
    expect(members()).toEqual(['a', 'b']);
  });

  it('follows a changed include behind an unchanged list, keeping a dropped feed for the retention period', async () => {
    serve('/list.opml', {
      status: 200,
      etag: '"l1"',
      body: opml(feed('a'), include('/inc.opml')),
    });
    serve('/inc.opml', { status: 200, etag: '"i1"', body: opml(feed('b')) });
    await refresh();
    serve('/inc.opml', { status: 200, etag: '"i2"', body: opml(feed('c')) });
    now += DAY;
    await refresh();
    expect(members()).toEqual(['a', 'c']);
    expect(served.get('/list.opml')).toBe(1);
    await poller.checkFeed(url('/c.xml'));
    expect(hits.get('/c.xml')).toBe(1);

    const sweepAt = (days: number) =>
      store.sweep({
        now: new Date(now + days * DAY).toISOString(),
        itemsBefore: new Date(now - 30 * DAY).toISOString(),
        feedsBefore: new Date(now + days * DAY - 30 * DAY).toISOString(),
        tombstonesBefore: new Date(now - 365 * DAY).toISOString(),
        removalsBefore: new Date(now - 365 * DAY).toISOString(),
      });
    sweepAt(29);
    expect(store.feeds.get(url('/b.xml'))).toBeDefined();
    sweepAt(31);
    expect(store.feeds.get(url('/b.xml'))).toBeUndefined();
  });

  it('drops an include the list stops naming, with its feeds and its stored copy', async () => {
    serve('/list.opml', { status: 200, body: opml(feed('a'), include('/inc.opml')) });
    serve('/inc.opml', { status: 200, body: opml(feed('b')) });
    await refresh();
    expect(includeRow('/inc.opml')).toBeDefined();
    serve('/list.opml', { status: 200, body: opml(feed('a')) });
    await refresh();
    expect(members()).toEqual(['a']);
    expect(includeRow('/inc.opml')).toBeUndefined();
  });
});

describe('an include that fails', () => {
  async function storedThenFailing(reply: Reply): Promise<void> {
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), include('/inc.opml'), feed('c')),
    });
    serve('/inc.opml', { status: 200, body: opml(feed('b')) });
    await refresh();
    serve('/inc.opml', reply);
    now += DAY;
    await refresh();
  }

  it.each([
    ['answers 500', { status: 500 }, /HTTP 500/],
    [
      'is an HTML page',
      { status: 200, type: 'text/html', body: '<!DOCTYPE html><html></html>' },
      /HTML page/,
    ],
    ['is a feed, not OPML', { status: 200, body: RSS }, /Not OPML/],
  ])('keeps its last good feeds when it %s, and records why', async (_, reply, error) => {
    await storedThenFailing(reply);
    expect(members()).toEqual(['a', 'b', 'c']);
    expect(includeRow('/inc.opml')?.errorString).toMatch(error);
    expect(logged.some((line) => error.test(line) && line.includes('keeping'))).toBe(true);
  });

  it('is refused above the size limit, the rest of the list served', async () => {
    await poller.stop();
    startPoller({ maxFeedBytes: 400 });
    serve('/list.opml', { status: 200, body: opml(feed('a'), include('/inc.opml')) });
    serve('/inc.opml', {
      status: 200,
      body: opml(feed('b'), '<!-- padding -->'.repeat(30)),
    });
    await refresh();
    expect(members()).toEqual(['a']);
    expect(includeRow('/inc.opml')?.errorString).toMatch(/larger than 400 bytes/);
  });

  it('is never fetched from a private address', async () => {
    const internal = 'http://10.0.0.1/inc.opml';
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), `<outline type="include" url="${internal}"/>`),
    });
    await refresh();
    expect(members()).toEqual(['a']);
    const row = store.includes.get({ opmlUrl: url('/list.opml'), includeUrl: internal });
    expect(row?.errorString).toMatch(/private address/);
  });

  it('keeps its last good feeds, as does every include after it, once the list check runs out of time', async () => {
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), include('/slow.opml'), include('/next.opml')),
    });
    serve('/slow.opml', { status: 200, body: opml(feed('b')) });
    serve('/next.opml', { status: 200, body: opml(feed('c')) });
    await refresh();
    await poller.stop();
    startPoller({ listCheckMs: 500, fetchTimeoutMs: 10 * MINUTE });
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), include('/slow.opml'), include('/next.opml'), feed('e')),
    });
    serve('/slow.opml', { status: 200, held: true, body: opml(feed('d')) });
    now += DAY;
    await refresh();
    expect(members()).toEqual(['a', 'b', 'c', 'e']);
    expect(hits.get('/next.opml')).toBe(1);
    for (const path of ['/slow.opml', '/next.opml'])
      expect(includeRow(path)?.errorString).toMatch(/not read within the list check/);
  });

  it('recovers once it answers again', async () => {
    await storedThenFailing({ status: 500 });
    serve('/inc.opml', { status: 200, body: opml(feed('d')) });
    await refresh();
    expect(members()).toEqual(['a', 'd', 'c']);
    expect(includeRow('/inc.opml')?.errorString).toBeNull();
  });
});

describe('includes at scale', () => {
  it('resolve a relative url against the document that names it', async () => {
    serve('/list.opml', {
      status: 200,
      body: opml(feed('a'), '<outline type="include" url="sub/inc.opml"/>'),
    });
    serve('/sub/inc.opml', {
      status: 200,
      body: opml(feed('b'), '<outline type="include" url="deep.opml"/>'),
    });
    serve('/sub/deep.opml', { status: 200, body: opml(feed('c')) });
    await refresh();
    expect(members()).toEqual(['a', 'b', 'c']);
  });

  it(`read ${MAX_INCLUDES} per list and log the rest as skipped`, async () => {
    const names = Array.from({ length: MAX_INCLUDES + 1 }, (_, n) => `/i${n}.opml`);
    serve('/list.opml', { status: 200, body: opml(...names.map(include)) });
    for (const name of names) serve(name, { status: 200, body: opml() });
    await refresh();
    expect(names.map((name) => hits.get(name) ?? 0)).toEqual([
      ...names.slice(0, MAX_INCLUDES).map(() => 1),
      0,
    ]);
    expect(logged).toContain(
      `list ${url('/list.opml')}: include ${url(names.at(-1)!)} skipped: over the limit`,
    );
  });
});

describe('a list refresh in progress', () => {
  const dueBy = (at: number) => store.lists.due(new Date(at).toISOString());

  /** Starts a refresh and resolves once it is fetching the include, which it holds. */
  async function refreshHeldAtInclude(): Promise<{ running: Promise<void> }> {
    serve('/list.opml', { status: 200, body: opml(feed('a'), include('/inc.opml')) });
    serve('/inc.opml', { status: 200, held: true, body: opml(feed('b')) });
    const included = arrival('/inc.opml');
    const running = refresh();
    await included;
    return { running };
  }

  it('keeps a push ping, due a cooldown after the refresh ends', async () => {
    const { running } = await refreshHeldAtInclude();
    now += 2 * MINUTE;
    poller.notify(url('/list.opml'));
    now += MINUTE;
    release();
    await running;
    expect(dueBy(now + MINUTE - 1)).toEqual([]);
    expect(dueBy(now + MINUTE)).toEqual([url('/list.opml')]);
  });

  it('writes nothing, and fetches no feed, for a list its last river drops', async () => {
    const { running } = await refreshHeldAtInclude();
    follow(store, []);
    poller.syncLists();
    release();
    await running;
    expect(logged.filter((line) => line.startsWith('poller:'))).toEqual([]);
    expect(store.lists.get(url('/list.opml'))).toBeUndefined();
    expect(includeRow('/inc.opml')).toBeUndefined();
    expect(store.feeds.get(url('/a.xml'))).toBeUndefined();
  });
});
