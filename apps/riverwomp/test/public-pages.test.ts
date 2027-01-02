import { headerSignIn } from '@wompland/oidc-client/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Store } from '../src/db/store.ts';
import { LOCAL_OWNER, ownerId } from '../src/owner.ts';
import type { RiverDraft } from '../src/river-draft.ts';
import { openConfig } from './support/config.ts';
import { LIST, OTHER, q, seed, setup } from './support/http-app.ts';
import manifest from '../package.json' with { type: 'json' };

const FORWARDED = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'river.example' };
const RIVER = '/r/local/example/';
const BLOGROLL = '/r/local/example/blogroll';

/** The page with each run of white space as one space. */
async function pageText(res: Response): Promise<string> {
  return (await res.text()).replace(/\s+/g, ' ');
}

const scripts = (page: string) => [...page.matchAll(/<script[^>]*>/g)].map(([tag]) => tag);
const policyOf = (res: Response) =>
  (res.headers.get('content-security-policy') ?? '').split('; ').sort();

describe('a person’s page', () => {
  it('lists their rivers with the title they gave, or else the OPML list’s own', async () => {
    const { app, deps } = setup();
    deps.store.rivers.create(LOCAL_OWNER, draft('untitled', LIST));
    const res = await app.request('/r/local/');
    const page = await pageText(res);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page).toContain('href="/r/local/example/">Example &lt;list&gt;</a>');
    expect(page).not.toContain('Example <list>');
    expect(page).toContain('href="/r/local/untitled/">Head title</a>');
    expect(page).toContain(`href="/r/local/other/">${OTHER}</a>`);
    expect(page).toContain('href="/r/local/other/blogroll"');
  });
});

describe('hosted pages', () => {
  it('renders the blogroll element pointed at the request origin', async () => {
    const page = await pageText(await setup().app.request(BLOGROLL));
    expect(page).toContain(
      `<river-blogroll opml="${LIST}" server="http://localhost/" socket="ws://localhost/_ws/" ></river-blogroll>`,
    );
    expect(page).toContain(`href="${RIVER}"`);
  });

  it('loads nothing but RiverWomp’s own files on the blogroll page', async () => {
    const res = await setup().app.request(BLOGROLL);
    expect(scripts(await res.text())).toEqual([
      '<script type="module" src="/static/client/river-blogroll.js">',
      `<script type="module" src="/assets/app-menu.js?v=${manifest.version}">`,
    ]);
    expect(policyOf(res)).toEqual(
      [
        "default-src 'none'",
        "manifest-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        "img-src 'self' https:",
        "connect-src 'self' http://localhost ws://localhost",
      ].sort(),
    );
  });

  it('renders the river element pointed at the request origin', async () => {
    const page = await pageText(await setup().app.request(RIVER));
    expect(page).toContain(`<river-river opml="${LIST}" server="http://localhost/"></river-river>`);
    expect(page).toContain('Example &lt;list&gt;');
    expect(page).toContain('Ours');
  });

  it('loads nothing but RiverWomp’s own files on the river page, and takes markup only from its policy', async () => {
    const res = await setup().app.request(RIVER);
    const page = await res.text();
    expect(scripts(page)).toEqual([
      '<script type="module" src="/static/client/river-river.js">',
      `<script type="module" src="/assets/app-menu.js?v=${manifest.version}">`,
    ]);
    expect(page).toContain('<link rel="stylesheet" href="/static/client/river.css" />');
    expect(policyOf(res)).toEqual(
      [
        "default-src 'none'",
        "manifest-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        "img-src 'self' https:",
        'media-src https: http:',
        "connect-src 'self' http://localhost",
        "require-trusted-types-for 'script'",
        'trusted-types river',
      ].sort(),
    );
  });

  it.each([RIVER, BLOGROLL, `${RIVER}embed`, '/embed', '/r/local/', '/r/local/nope/'])(
    'gives %s a header with the app menu and a way to sign in, the same for everyone',
    async (path) => {
      const { app } = setup({ signIn: headerSignIn });
      const signedIn = await app.request(path, { headers: { 'x-person': 'local' } });
      const page = await signedIn.text();
      expect(page).toContain('popovertarget="app-menu"');
      expect(page).toContain('data-app-menu="sign-in"');
      expect(page).toContain(
        `<script type="module" src="/assets/app-menu.js?v=${manifest.version}">`,
      );
      expect(page).toContain(
        `<link rel="stylesheet" href="/assets/styles.css?v=${manifest.version}" />`,
      );
      expect(page).toBe(await (await app.request(path)).text());
    },
  );

  it('lets the app menu sign out through the sign-in service', async () => {
    const config = openConfig({
      OIDC_ISSUER: 'https://auth.example/realm',
      OIDC_CLIENT_ID: 'riverwomp',
      OIDC_CLIENT_SECRET: 'secret',
      APP_URL: 'https://river.example',
      SESSION_SECRET: 'x'.repeat(32),
    });
    const { app } = setup({ config, signIn: headerSignIn });
    for (const path of [RIVER, BLOGROLL, '/r/local/', '/r/local/nope/']) {
      expect(policyOf(await app.request(path)), path).toContain(
        "form-action 'self' https://auth.example",
      );
    }
  });

  it('ignores X-Forwarded-Proto and X-Forwarded-Host', async () => {
    const res = await setup().app.request(BLOGROLL, { headers: FORWARDED });
    expect(await pageText(res)).toContain(
      'server="http://localhost/" socket="ws://localhost/_ws/"',
    );
    expect(policyOf(res).join()).not.toContain('river.example');
  });

  it('prefers APP_URL over the request', async () => {
    const { app } = setup({ config: openConfig({ APP_URL: 'https://public.example' }) });
    expect(await pageText(await app.request(RIVER))).toContain('server="https://public.example/"');
    const blogroll = await app.request(BLOGROLL);
    expect(await pageText(blogroll)).toContain(
      'server="https://public.example/" socket="wss://public.example/_ws/"',
    );
    expect(policyOf(blogroll)).toContain(
      "connect-src 'self' https://public.example wss://public.example",
    );
  });
});

describe('a river’s files', () => {
  it.each([
    ['river.json', '/getriverfromopml'],
    ['blogroll.json', '/getfeedlistfromopml'],
  ])('serves %s with the body and headers of %s', async (file, call) => {
    const { app } = setup();
    const res = await app.request(`${RIVER}${file}`);
    const same = await app.request(`${call}?url=${q(LIST)}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(await same.text());
    for (const name of ['access-control-allow-origin', 'cache-control', 'content-type', 'etag']) {
      expect([name, res.headers.get(name)]).toEqual([name, same.headers.get(name)]);
    }
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('answers 404 as JSON, to any origin, for a river that is not there', async () => {
    const res = await setup().app.request('/r/local/nope/river.json');
    expect(res.status).toBe(404);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual({ message: 'There is no river here.' });
  });
});

const draft = (slug: string, opmlUrl: string): RiverDraft => ({
  slug,
  opmlUrl,
  title: null,
  description: null,
  isPrivate: false,
});

describe('public addresses and usernames', () => {
  const ada = ownerId('id-ada');
  const bob = ownerId('id-bob');
  let store: Store;
  let app: ReturnType<typeof setup>['app'];

  beforeEach(() => {
    store = seed();
    ({ app } = setup({ store }));
    store.rivers.create(ada, draft('news', 'https://ada.example/list.opml'));
    store.rivers.create(bob, draft('news', 'https://bob.example/list.opml'));
  });

  /** Where a path redirects, or else whose list it shows, or else its status. */
  async function get(path: string): Promise<string | number> {
    const res = await app.request(path);
    if (res.status === 301) return `301 ${res.headers.get('location') ?? ''}`;
    if (res.status !== 200) return res.status;
    return /https:\/\/(ada|bob)\.example/.exec(await res.text())?.[1] ?? 200;
  }

  it('gives each person their own slugs', async () => {
    expect(await get('/r/id-ada/news/')).toBe('ada');
    expect(await get('/r/id-bob/news/')).toBe('bob');
  });

  it('serves the account id until there is a username, then redirects it', async () => {
    expect(await get('/r/id-ada/')).toBe('ada');
    store.usernames.recordUsername(ada, 'ada', 100);
    expect(await get('/r/ada/news/')).toBe('ada');
    expect(await get('/r/id-ada/news/')).toBe('301 /r/ada/news/');
    expect(await get('/r/id-ada/')).toBe('301 /r/ada/');
    expect(await get('/r/ADA/news/')).toBe('301 /r/ada/news/');
  });

  it.each([
    ['', ''],
    ['/', ''],
    ['/news', 'news/'],
    ['/news/', 'news/'],
    ['/news/blogroll', 'news/blogroll'],
    ['/news/embed', 'news/embed'],
    ['/news/river.json', 'news/river.json'],
    ['/news/blogroll.json', 'news/blogroll.json'],
  ])('redirects /r/<earlier username>%s straight to the newest', async (path, target) => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(ada, 'countess', 200);
    store.usernames.recordUsername(ada, 'lovelace', 300);
    for (const earlier of ['ada', 'countess', 'id-ada']) {
      const res = await app.request(`/r/${earlier}${path}`);
      expect(res.status).toBe(301);
      expect(res.headers.get('location')).toBe(`/r/lovelace/${target}`);
      expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    }
  });

  it('keeps the query, so an old address of a folder leads to the same folder', async () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    expect(await get('/r/id-ada/news/?folder=R%26D%20%C3%A9')).toBe(
      '301 /r/ada/news/?folder=R%26D%20%C3%A9',
    );
    expect(await get('/r/ada/news?folder=Tech')).toBe('301 /r/ada/news/?folder=Tech');
  });

  it('gives a username to whoever claims it later, and ends its redirects', async () => {
    store.usernames.recordUsername(ada, 'ada', 100);
    store.usernames.recordUsername(ada, 'countess', 200);
    store.usernames.recordUsername(bob, 'ada', 300);
    expect(await get('/r/ada/news/')).toBe('bob');
    expect(await get('/r/countess/news/')).toBe('ada');
  });

  it('adds a missing trailing slash', async () => {
    expect(await get('/r/local')).toBe('301 /r/local/');
    expect(await get('/r/local/example')).toBe('301 /r/local/example/');
  });

  it('answers 404 alike for unknown names, people with no rivers and unknown rivers', async () => {
    store.usernames.recordUsername(ownerId('id-cy'), 'cy', 100);
    for (const path of [
      '/r/nobody',
      '/r/nobody/',
      '/r/nobody/news/',
      '/r/id-cy',
      '/r/id-cy/',
      '/r/cy/',
      '/r/id-ada/nope',
      '/r/id-ada/nope/',
      '/r/id-ada/nope/blogroll',
      '/r/id-ada/nope/embed',
      '/r/id-ada/news/nope',
      '/r/',
      '/r',
    ]) {
      expect([path, await get(path)]).toEqual([path, 404]);
    }
  });
});
