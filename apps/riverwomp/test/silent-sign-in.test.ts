import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Store } from '../src/db/store.ts';
import { createSignIn } from '../src/http/sign-in.ts';
import { LOCAL_OWNER } from '../src/owner.ts';
import { A, ago, B, LIST, seed, setup } from './support/http-app.ts';

const ISSUER = 'https://auth.example';
/** What a browser sends when the person opens a page. */
const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

let app: ReturnType<typeof setup>['app'];
let store: Store;

beforeEach(() => {
  const signIn = createSignIn(
    {
      signIn: {
        issuer: ISSUER,
        clientId: 'riverwomp',
        clientSecret: 'secret',
        appUrl: 'https://river.example',
        sessionSecret: 'a session secret of at least 32 chars',
      },
      listWomps: [
        { name: 'OpmlWomp', url: 'https://opml.example', scope: 'opmlwomp.titles.read' },
        { name: 'TubeWomp', url: 'https://tube.example', scope: 'tubewomp.titles.read' },
      ],
      opmlWompOrigin: 'https://opml.example',
      dbPath: join(mkdtempSync(join(tmpdir(), 'riverwomp-')), 'riverwomp.db'),
    },
    () =>
      Promise.resolve(
        Response.json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
          scopes_supported: ['opmlwomp.titles.read', 'tubewomp.titles.read'],
        }),
      ),
  );
  store = seed();
  ({ app } = setup({ store, signIn }));
});

/** AuthWomp sends the browser back because nobody is signed in. */
async function comeBackSignedOut(leaving: Response): Promise<Response> {
  const state = new URL(leaving.headers.get('location') ?? '').searchParams.get('state') ?? '';
  return app.request(`/auth/callback?error=login_required&state=${state}`, {
    headers: { ...NAVIGATION, cookie: cookiesOf(leaving) },
  });
}

function cookiesOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((set) => set.split(';')[0])
    .join('; ');
}

describe('silent sign-in', () => {
  it('sends a browser opening the homepage to AuthWomp without showing anything', async () => {
    const res = await app.request('/', { headers: NAVIGATION });
    expect(res.status).toBe(302);
    const authorize = new URL(res.headers.get('location') ?? '');
    expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
    expect(authorize.searchParams.get('prompt')).toBe('none');
  });

  it('asks to see the person’s lists at the other womps', async () => {
    const res = await app.request('/', { headers: NAVIGATION });
    const scope = new URL(res.headers.get('location') ?? '').searchParams.get('scope') ?? '';
    expect(scope.split(' ')).toEqual(
      expect.arrayContaining(['opmlwomp.titles.read', 'tubewomp.titles.read']),
    );
  });

  it('shows the homepage to crawlers and link unfurlers', async () => {
    const res = await app.request('/', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('river-of-news feed reader');
  });

  it.each([
    '/r/local/',
    '/r/local/example/',
    '/r/local/example/blogroll',
    '/r/local/example/embed',
    '/embed',
  ])('sends a browser opening %s to AuthWomp, to come back to the same page', async (path) => {
    const res = await app.request(path, { headers: NAVIGATION });
    expect(res.status).toBe(302);
    const authorize = new URL(res.headers.get('location') ?? '');
    expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
    expect(authorize.searchParams.get('prompt')).toBe('none');
  });

  it('comes back to the folder that was asked for, and does not leave for an unknown one', async () => {
    store.lists.recordFetched(
      LIST,
      {
        head: {},
        outlines: [
          { xmlUrl: A, title: 'A', folders: [{ title: 'R&D', position: 0 }] },
          { xmlUrl: B, title: 'B' },
        ],
      },
      ago(0),
    );
    const page = '/r/local/example/?folder=R%26D';
    const leaving = await app.request(page, { headers: NAVIGATION });
    expect(leaving.status).toBe(302);
    const back = await comeBackSignedOut(leaving);
    expect(back.headers.get('location')).toBe(page);
    const unknown = await app.request('/r/local/example/?folder=Nope', { headers: NAVIGATION });
    expect(unknown.status).toBe(404);
  });

  it('shows a river page to a browser that comes back with nobody signed in', async () => {
    const page = '/r/local/example/';
    const leaving = await app.request(page, { headers: NAVIGATION });
    const back = await comeBackSignedOut(leaving);
    const shown = await app.request(page, { headers: { ...NAVIGATION, cookie: cookiesOf(back) } });
    expect(shown.status).toBe(200);
  });

  it('shows such a browser that a river is not there', async () => {
    const page = '/r/local/nope/';
    const leaving = await app.request(page, { headers: NAVIGATION });
    const back = await comeBackSignedOut(leaving);
    const shown = await app.request(page, { headers: { ...NAVIGATION, cookie: cookiesOf(back) } });
    expect(shown.status).toBe(404);
  });

  it.each([
    ['crawlers', {}],
    ['link unfurlers', { accept: 'text/html' }],
    [
      'a site that embeds the river in a frame',
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    ],
  ])('shows a river page, its embed tab and the embedding guide to %s', async (_who, headers) => {
    for (const path of ['/r/local/example/', '/r/local/example/embed', '/embed']) {
      const res = await app.request(path, { headers });
      expect([path, res.status]).toEqual([path, 200]);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
  });

  it.each([
    '/healthz',
    '/r/local/example/river.json',
    '/r/local/example/blogroll.json',
    '/static/client/river-river.js',
    `/api/river?url=${encodeURIComponent(LIST)}`,
    `/getriverfromopml?url=${encodeURIComponent(LIST)}`,
  ])('never redirects %s', async (path) => {
    expect((await app.request(path, { headers: NAVIGATION })).status).toBe(200);
  });

  it('never redirects an address of a person or a file that shows nothing', async () => {
    for (const path of ['/r/nobody/', '/r/local/nope/river.json', '/r/local/nope/a/b']) {
      expect([path, (await app.request(path, { headers: NAVIGATION })).status]).toEqual([
        path,
        404,
      ]);
    }
  });

  it('sends a browser there from a river it does not find, as from a private one', async () => {
    store.rivers.create(LOCAL_OWNER, {
      opmlUrl: 'https://secret.example/list.opml',
      slug: 'mine',
      title: null,
      description: null,
      isPrivate: true,
    });
    for (const slug of ['mine', 'nope']) {
      for (const page of ['', '/', '/blogroll', '/embed']) {
        const path = `/r/local/${slug}${page}`;
        const res = await app.request(path, { headers: NAVIGATION });
        expect([path, res.status]).toEqual([path, 302]);
        expect(res.headers.get('location')).toMatch(/^https:\/\/auth\.example\/authorize\?/);
        expect((await app.request(path)).status).toBe(404);
      }
    }
  });
});
