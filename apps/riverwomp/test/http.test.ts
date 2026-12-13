import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../src/config.ts';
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

const FORWARDED = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'river.example' };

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

  it('getriverfromopml sections the window newest first, with a feed in two sections', async () => {
    const { body } = await getJson(`/getriverfromopml?url=${q(LIST)}`);
    const river = body as {
      feeds: { feedUrl: string; whenReceived: string; items: { title: string }[] }[];
      metadata: unknown;
    };
    expect(river.feeds.map((s) => [s.feedUrl, s.items.map((i) => i.title)])).toEqual([
      [A, ['A newest']],
      [B, ['B middle']],
      [A, ['A oldest']],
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
    const whitelist = () => {
      throw new Error('boom');
    };
    const res = await setup({ whitelist }).app.request(`/getfeedlistfromopml?url=${q(LIST)}`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ message: 'Internal server error.' });
    expect(logged.mock.calls.join('\n')).toContain('boom');
    logged.mockRestore();
  });

  it.each([
    ['the API', `/getfeedlistfromopml?url=${encodeURIComponent(LIST)}`],
    ['a page', '/lists/example/'],
    ['a static file', '/static/site.css'],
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

describe('hosted pages', () => {
  it('indexes every list with whitelist metadata, falling back to the URL', async () => {
    const res = await setup().app.request('/');
    const page = await res.text();
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page).toContain('Example &lt;list&gt;');
    expect(page).not.toContain('Example <list>');
    expect(page).toContain('href="/lists/example/"');
    expect(page).toContain('href="/lists/other/river"');
    expect(page).toContain(`<h2>${OTHER}</h2>`);
  });

  it('renders the blogroll element pointed at the request origin', async () => {
    const res = await setup().app.request('/lists/example/');
    const page = await res.text();
    expect(page).toContain(`<river-blogroll
  opml="${LIST}"
  server="http://localhost/"
  socket="ws://localhost/_ws/"
></river-blogroll>`);
    expect(page).toContain('<script type="module" src="/static/client/river-blogroll.js">');
    expect(page).toContain('href="/"');
  });

  it('loads nothing but River’s own files on the blogroll page', async () => {
    const res = await setup().app.request('/lists/example/');
    const page = await res.text();
    expect(page).not.toContain('amazonaws');
    expect([...page.matchAll(/<script[^>]*>/g)].map(([tag]) => tag)).toEqual([
      '<script type="module" src="/static/client/river-blogroll.js">',
    ]);
    const csp = (res.headers.get('content-security-policy') ?? '').split('; ');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("img-src 'self'");
    expect(csp).toContain("connect-src 'self' http://localhost ws://localhost");
    expect(csp.join('; ')).not.toMatch(/unsafe|amazonaws|font-src/);
  });

  it('renders the river element pointed at the request origin', async () => {
    const page = await (await setup().app.request('/lists/example/river')).text();
    expect(page).toContain(`<river-river opml="${LIST}" server="http://localhost/"></river-river>`);
  });

  it('loads nothing but River’s own files on the river page, and takes markup only from its policy', async () => {
    const res = await setup().app.request('/lists/example/river');
    const page = await res.text();
    expect(page).not.toMatch(/amazonaws|jquery|riverviewer|static\/river\.js/);
    expect([...page.matchAll(/<script[^>]*>/g)].map(([tag]) => tag)).toEqual([
      '<script type="module" src="/static/client/river-river.js">',
    ]);
    expect(page).toContain('<link rel="stylesheet" href="/static/client/river.css">');
    const csp = (res.headers.get('content-security-policy') ?? '').split('; ');
    expect(csp).toEqual([
      "default-src 'none'",
      "manifest-src 'self'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' https:",
      'media-src https: http:',
      "connect-src 'self' http://localhost",
      "require-trusted-types-for 'script'",
      'trusted-types river',
    ]);
  });

  it('ignores X-Forwarded-Proto and X-Forwarded-Host', async () => {
    const res = await setup().app.request('/lists/example/', { headers: FORWARDED });
    expect(await res.text()).toContain(
      'server="http://localhost/"\n  socket="ws://localhost/_ws/"',
    );
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("connect-src 'self' http://localhost ws://localhost");
    expect(csp).not.toContain('river.example');
  });

  it('prefers PUBLIC_URL over the request', async () => {
    const config = loadConfig({ PUBLIC_URL: 'https://public.example' });
    const res = await setup({ config }).app.request('/lists/example/river');
    const page = await res.text();
    expect(page).toContain('server="https://public.example/"');
    const blogroll = await setup({ config }).app.request('/lists/example/');
    expect(await blogroll.text()).toContain(
      'server="https://public.example/"\n  socket="wss://public.example/_ws/"',
    );
    expect(blogroll.headers.get('content-security-policy')).toContain(
      "connect-src 'self' https://public.example wss://public.example",
    );
  });

  it('redirects the bare slug and 404s an unknown one', async () => {
    const { app } = setup();
    const redirect = await app.request('/lists/example');
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('location')).toBe('/lists/example/');
    for (const path of ['/lists/nope', '/lists/nope/', '/lists/nope/river'])
      expect((await app.request(path)).status).toBe(404);
  });
});
