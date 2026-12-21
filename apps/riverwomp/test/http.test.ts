import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { describe, expect, it, vi } from 'vitest';

import type { FeedRecord } from '../src/types.ts';
import {
  LIST,
  OTHER,
  A,
  B,
  EMPTY,
  BUSY,
  ago,
  seed,
  setup,
  q,
  getJson,
} from './support/http-app.ts';

describe('FeedLand API', () => {
  it('getfeedlistfromopml returns head and feedlist in OPML order', async () => {
    const { app } = setup();
    const res = await app.request(`/getfeedlistfromopml?url=${q(LIST)}&junk=1`);
    const body = (await res.json()) as {
      head: Record<string, string>;
      feedlist: Partial<FeedRecord>[];
    };
    expect(body.head).toEqual({
      title: 'Head title',
      'source:cloud': 'https://rpc.example/pleaseNotify',
    });
    expect(body.feedlist.map((f) => f.feedUrl)).toEqual([A, B, EMPTY, BUSY]);
    expect(body.feedlist[0]).toMatchObject({
      feedUrl: A,
      title: `${A} title`,
      htmlUrl: 'https://a.example/',
      whenUpdated: expect.any(String),
    });
    for (const feed of body.feedlist) expect(feed.whenCreated).toEqual(expect.any(String));
  });

  it('omits whenUpdated for a feed that has never changed', async () => {
    const store = seed();
    store.lists.recordFetched(
      LIST,
      { head: {}, outlines: [{ xmlUrl: 'https://new.example/feed', title: 'New' }] },
      ago(0),
    );
    const { app } = setup({ store });
    const body = (await (await app.request(`/getfeedlistfromopml?url=${q(LIST)}`)).json()) as {
      feedlist: Record<string, unknown>[];
    };
    expect(body.feedlist[0]).toHaveProperty('whenCreated');
    expect(body.feedlist[0]).not.toHaveProperty('whenUpdated');
  });

  it('sends CORS, JSON and a short cache on success', async () => {
    const { res } = await getJson(`/getfeed?url=${q(A)}`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('getriverfromopml sections the river newest first, however old, with a feed in several sections', async () => {
    const { body } = await getJson(`/getriverfromopml?url=${q(LIST)}`);
    const river = body as {
      feeds: { feedUrl: string; whenReceived: string; items: { title: string }[] }[];
      metadata: unknown;
    };
    expect(river.feeds.map((s) => s.feedUrl)).toEqual([A, B, A, BUSY, A, BUSY]);
    const titles = river.feeds.map((s) => s.items.map((i) => i.title));
    expect([...titles.slice(0, 3), titles[4]]).toEqual([
      ['A newest'],
      ['B middle'],
      ['A oldest'],
      ['A last week'],
    ]);
    expect(river.feeds[0]?.whenReceived).toEqual(expect.any(String));
    expect(river.metadata).toEqual({ cachekey: LIST, feedUrlList: [A, B, EMPTY, BUSY] });
  });

  it('serves getriver, which FeedLand calls for list URLs not ending in .opml, like getriverfromopml', async () => {
    const { app } = setup();
    const query = `url=${q(LIST)}`;
    const fromOpml = await app.request(`/getriverfromopml?${query}`);
    const river = await app.request(`/getriver?${query}&screenname=undefined`);
    expect(river.status).toBe(200);
    expect(await river.json()).toEqual(await fromOpml.json());
    expect((await app.request(`/getriver?url=${q(OTHER)}x`)).status).toBe(403);
    expect((await app.request('/getriver?screenname=someone')).status).toBe(400);
  });

  it('getfeed returns the feed record with both htmlUrl and link', async () => {
    const { body } = await getJson(`/getfeed?url=${q(A)}&flAuthenticated=true`);
    expect(body).toMatchObject({
      feedUrl: A,
      htmlUrl: 'https://a.example/',
      link: 'https://a.example/',
    });
  });

  it.each(['/getfeed', '/getfeeditems'])(
    '%s answers for a feed under its old URL',
    async (path) => {
      const { app, deps } = setup();
      const MOVED = 'https://a.example/rss';
      const served = new Set(deps.store.items.forFeed(A, 100).map((item) => item.guid));
      deps.store.feedAliases.move(A, MOVED, served);
      const res = await app.request(`${path}?url=${q(A)}`);
      expect(res.status).toBe(200);
      expect(JSON.stringify(await res.json())).toContain(MOVED);
    },
  );

  it('getfeeditems returns newest first, honours maxItems, and caps it at 100', async () => {
    const { app } = setup();
    const items = async (params: string) =>
      (await (await app.request(`/getfeeditems?${params}`)).json()) as unknown[];
    expect(await items(`url=${q(A)}&maxItems=1`)).toMatchObject([{ title: 'A newest' }]);
    expect(await items(`url=${q(BUSY)}`)).toHaveLength(20);
    expect(await items(`url=${q(BUSY)}&maxItems=500`)).toHaveLength(100);
    expect(await items(`url=${q(EMPTY)}`)).toEqual([]);
  });

  it('serves neither markdowntext nor outline, which a FeedLand client writes into its page', async () => {
    const { app, deps } = setup();
    const source = {
      markdowntext: '**Hi** there',
      outline: { text: 'Hi', type: 'outline', subs: [{ text: 'there' }] },
    };
    deps.store.feeds.recordFetched(
      A,
      { items: [{ guid: 'a0', pubDate: ago(0.5), description: 'Hi there', ...source }] },
      { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) },
    );
    const items = await (await app.request(`/getfeeditems?url=${q(A)}&maxItems=1`)).json();
    expect(items).toMatchObject([{ guid: 'a0', description: 'Hi there' }]);
    expect(JSON.stringify(items)).not.toMatch(/markdowntext|outline/);
    const river = (await (await app.request(`/getriverfromopml?url=${q(LIST)}`)).json()) as {
      feeds: { items: unknown[] }[];
    };
    expect(river.feeds[0]?.items[0]).toMatchObject({
      guid: 'a0',
      description: 'Hi there',
    });
    expect(JSON.stringify(river)).not.toMatch(/markdowntext|"outline"/);
  });

  it.each([
    ['/getfeedlistfromopml', 400, 'The url parameter is required.'],
    [`/getriverfromopml?url=${q(OTHER + 'x')}`, 403, 'This server does not serve that OPML list.'],
    [`/getfeed?url=${q('https://nope.example/')}`, 500, 'The feed is not in the database.'],
    [`/getfeeditems?url=${q('https://nope.example/')}`, 404, 'The feed is not in the database.'],
  ])('%s answers %i with a message', async (path, status, message) => {
    const { res, body } = await getJson(path);
    expect(res.status).toBe(status);
    expect(body).toEqual({ message });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('other routes', () => {
  it('serves healthz and the push routes', async () => {
    const { app } = setup();
    expect(await (await app.request('/healthz')).text()).toBe('ok');
    expect(await (await app.request('/rsscloud', { method: 'POST' })).text()).toBe('pushed');
  });

  it('passes a body-limit refusal through as 413 without logging it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const limited = new Hono().post('/rsscloud', bodyLimit({ maxSize: 4 }), (c) =>
      c.text('pushed'),
    );
    const push = { ...setup().deps.push, routes: limited };
    const res = await setup({ push }).app.request('/rsscloud', {
      method: 'POST',
      body: 'far too long',
    });
    expect(res.status).toBe(413);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('answers an unexpected error with a logged 500', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, deps } = setup();
    vi.spyOn(deps.store.lists, 'get').mockImplementation(() => {
      throw new Error('boom');
    });
    const res = await app.request(`/getfeedlistfromopml?url=${q(LIST)}`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ message: 'Internal server error.' });
    expect(logged.mock.calls.join('\n')).toContain('boom');
    logged.mockRestore();
  });

  it.each([
    ['the API', `/getfeedlistfromopml?url=${encodeURIComponent(LIST)}`],
    ['a page', '/r/local/example/'],
    ['a static file', '/static/client/river.css'],
  ])('answers a repeat request for %s with an empty 304', async (_what, path) => {
    const { app } = setup();
    const first = await app.request(path);
    const tag = first.headers.get('etag');
    expect(tag).toBeTruthy();
    const again = await app.request(path, { headers: { 'If-None-Match': tag! } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    const stale = await app.request(path, { headers: { 'If-None-Match': '"stale"' } });
    expect(stale.status).toBe(200);
  });

  it('keeps the CORS header on an API 304', async () => {
    const { app } = setup();
    const path = `/getfeedlistfromopml?url=${encodeURIComponent(LIST)}`;
    const headers = { Origin: 'https://elsewhere.example' };
    const tag = (await app.request(path, { headers })).headers.get('etag')!;
    const again = await app.request(path, {
      headers: { ...headers, 'If-None-Match': tag },
    });
    expect(again.status).toBe(304);
    expect(again.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('never answers a push verification with 304', async () => {
    const push = new Hono().get('/websub', (c) => c.text(c.req.query('hub.challenge') ?? ''));
    const { app } = setup({ push: { ...setup().deps.push, routes: push } });
    const res = await app.request('/websub?hub.challenge=abc', {
      headers: { 'If-None-Match': '*' },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('abc');
  });

  // A browser refuses to run a module script served with any other type.
  it.each(['river-blogroll', 'river-river'])(
    'serves %s as JavaScript and its sheet as CSS',
    async (name) => {
      const { app } = setup();
      const module = await app.request(`/static/client/${name}.js`, {
        headers: { origin: 'https://iheartrss.example' },
      });
      expect(module.status).toBe(200);
      // Another site's page can load the module.
      expect(module.headers.get('access-control-allow-origin')).toBe('*');
      expect(module.headers.get('content-type')).toMatch(/^text\/javascript/);
      expect(await module.text()).toContain(`customElements.define('${name}'`);
      const sheet = await app.request('/static/client/river.css');
      expect(sheet.headers.get('content-type')).toMatch(/^text\/css/);
    },
  );

  it('serves the client files unsniffed, cached for five minutes', async () => {
    const res = await setup().app.request('/static/client/api.js');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
  });
});
