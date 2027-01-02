import { headerSignIn } from '@wompland/oidc-client/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Store } from '../src/db/store.ts';
import { openConfig } from './support/config.ts';
import { ago, q, setup } from './support/http-app.ts';
import {
  ada,
  bob,
  CANARY,
  draft,
  PUBLIC_LIST,
  SECRET,
  seedPrivateRiver,
  setPrivate,
  SHARED_FEED,
} from './support/private-river.ts';
import { browserOf } from './support/sign-in.ts';

let store: Store;
let riverId: string;
let app: ReturnType<typeof setup>['app'];
let adas: ReturnType<typeof browserOf>;
let bobs: ReturnType<typeof browserOf>;

beforeEach(() => {
  ({ store, riverId } = seedPrivateRiver());
  ({ app } = setup({ store, signIn: headerSignIn }));
  adas = browserOf(app, 'id-ada ada 100');
  bobs = browserOf(app, 'id-bob bob 100');
});

const pageText = async (res: Response | Promise<Response>) =>
  (await (await res).text()).replace(/\s+/g, ' ');
const statusOf = async (res: Response | Promise<Response>) => (await res).status;

const FILES_AND_CALLS = [
  '/r/ada/mine/river.json',
  '/r/ada/mine/blogroll.json',
  `/api/river?url=${q(SECRET.list)}`,
  `/getriver?url=${q(SECRET.list)}`,
  `/getriverfromopml?url=${q(SECRET.list)}`,
  `/getfeedlistfromopml?url=${q(SECRET.list)}`,
  `/getfeed?url=${q(SECRET.failing)}`,
  `/getfeeditems?url=${q(SECRET.feed)}`,
  `/getfeeditems?url=${q(SECRET.oldFeed)}`,
];

describe('the owner of a private river', () => {
  it.each(['/r/ada/mine/', '/r/ada/mine/blogroll', '/r/ada/mine/embed', ...FILES_AND_CALLS])(
    'gets %s, which nothing else may keep or read',
    async (path) => {
      const res = await adas.get(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(CANARY);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    },
  );

  it('sees on its page that it is private', async () => {
    const page = await pageText(adas.get('/r/ada/mine/'));
    expect(page).toContain('Private, only you can see it');
    expect(page).not.toContain('href="/r/ada/"');
  });

  it('is told on its embed page that it cannot be embedded', async () => {
    const page = await pageText(adas.get('/r/ada/mine/embed'));
    expect(page).toContain('A private river cannot be shown on another page');
    expect(page).not.toContain('&lt;river-river');
  });

  it('is sent from an old address of it to the new one, and no one else is', async () => {
    const res = await adas.get('/r/id-ada/mine/?folder=x');
    expect([res.status, res.headers.get('location')]).toEqual([301, '/r/ada/mine/?folder=x']);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await statusOf(bobs.get('/r/id-ada/mine/'))).toBe(404);
  });

  it('sees the icons of its feeds, which only their browser may keep', async () => {
    const icon = `/api/icon?url=${q(SECRET.feed)}`;
    const res = await adas.get(icon);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(await statusOf(bobs.get(icon))).toBe(404);
  });

  it('gets what everyone gets of a feed that a public river has too', async () => {
    const path = `/getfeed?url=${q(SHARED_FEED)}`;
    const res = await adas.get(path);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    const text = await res.text();
    expect(text).toBe(await (await app.request(path)).text());
    expect(text).not.toContain(CANARY);
  });

  it('is the local owner when RiverWomp runs open, and no other site can read it there', async () => {
    const open = setup({ store: seedPrivateRiver().store }).app;
    expect(await statusOf(open.request('/r/ada/mine/'))).toBe(404);
    await browserOf(open, '').post('/rivers', {
      url: 'https://local.example/list.opml',
      slug: 'mine',
      visibility: 'private',
    });
    const res = await open.request('/r/local/mine/river.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('a womp with a token', () => {
  const icon = (token: string, feed = SECRET.feed) =>
    app.request(`/api/icon?url=${q(feed)}`, { headers: { authorization: token } });

  it('sees the icons of the private rivers of the person it asks for, and of no one else', async () => {
    const res = await icon('Bearer riverwomp.rivers.read for id-ada');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(await statusOf(icon('Bearer riverwomp.rivers.read for id-bob'))).toBe(404);
  });

  it('is refused when its token is not good, whatever it asks about', async () => {
    for (const feed of [SECRET.feed, SHARED_FEED, 'https://nothing.example/']) {
      expect(await statusOf(icon('Bearer nonsense', feed))).toBe(401);
      expect(await statusOf(icon('Bearer riverwomp.rivers.write for id-ada', feed))).toBe(403);
    }
  });

  it('does not open pages or other calls with it', async () => {
    const headers = { authorization: 'Bearer riverwomp.rivers.read for id-ada' };
    for (const path of ['/r/ada/mine/', ...FILES_AND_CALLS])
      expect([path, (await app.request(path, { headers })).status]).not.toEqual([path, 200]);
  });
});

describe('a person’s page', () => {
  it('leaves out private rivers, for their owner too', async () => {
    store.rivers.create(ada, draft('news', PUBLIC_LIST));
    for (const page of [
      await pageText(app.request('/r/ada/')),
      await pageText(adas.get('/r/ada/')),
    ]) {
      expect(page).toContain('/r/ada/news/');
      expect(page).not.toContain('/r/ada/mine/');
      expect(page).not.toContain(CANARY);
    }
  });

  it('is not there for someone with only private ones', async () => {
    for (const path of ['/r/ada', '/r/ada/', '/r/id-ada/'])
      expect([path, await statusOf(adas.get(path))]).toEqual([path, 404]);
  });
});

describe('a list that a public and a private river use', () => {
  const calls = [
    `/api/river?url=${q(SECRET.list)}`,
    `/getfeedlistfromopml?url=${q(SECRET.list)}`,
    `/getfeed?url=${q(SECRET.failing)}`,
    `/api/icon?url=${q(SECRET.feed)}`,
    '/r/bob/also/',
  ];

  it('stays public, and the private river stays hidden', async () => {
    store.rivers.create(bob, draft('also', SECRET.list));
    for (const path of calls) {
      const res = await app.request(path);
      expect([path, res.status]).toEqual([path, 200]);
      expect(res.headers.get('cache-control')).toMatch(/^public|^no-cache/);
    }
    for (const path of ['/r/ada/mine/', '/r/ada/mine/river.json', '/r/ada/'])
      expect([path, await statusOf(app.request(path))]).toEqual([path, 404]);
  });

  it('is private again once the public river goes', async () => {
    const river = store.rivers.create(bob, draft('also', SECRET.list));
    store.rivers.delete(bob, river.id);
    for (const path of calls) expect(await statusOf(app.request(path))).not.toBe(200);
  });
});

describe('switching', () => {
  const edit = (form: Record<string, string>) =>
    adas.post(`/rivers/${riverId}`, { url: SECRET.list, slug: 'mine', ...form });
  const PATHS = ['/r/ada/mine/', '/r/ada/', ...FILES_AND_CALLS.slice(0, 7)];

  it('makes a private river public, and private again, with its address and its place', async () => {
    const before = store.rivers.getOwned(ada, riverId);
    expect(await statusOf(edit({ visibility: 'public' }))).toBe(303);
    for (const path of PATHS)
      expect([path, await statusOf(app.request(path))]).toEqual([path, 200]);

    expect(await statusOf(edit({ visibility: 'private' }))).toBe(303);
    for (const path of PATHS)
      expect([path, await statusOf(app.request(path))]).not.toEqual([path, 200]);
    expect(store.rivers.getOwned(ada, riverId)).toEqual({ ...before, description: null });
  });

  it('happens only when the form says so', async () => {
    await edit({});
    expect(store.rivers.getOwned(ada, riverId).isPrivate).toBe(true);
    const [open] = store.rivers.listFor(bob);
    await bobs.post(`/rivers/${open!.id}`, { url: PUBLIC_LIST, slug: 'open' });
    expect(store.rivers.getOwned(bob, open!.id).isPrivate).toBe(false);
  });

  it('shows in the form which it is', async () => {
    const checked = async (path: string) =>
      /value="(\w+)" aria-describedby="[^"]*" checked/.exec(await pageText(adas.get(path)))?.[1];
    expect(await checked(`/rivers/${riverId}/edit`)).toBe('private');
    expect(await checked('/rivers/new')).toBe('public');
  });

  it('lets the old address of a feed lead on once a public list names it', () => {
    setPrivate(store, ada, 'mine', false);
    expect(store.visibility.visibleFeed(SECRET.oldFeed, undefined)).toBeUndefined();
    const outlines = [{ xmlUrl: SECRET.oldFeed, title: 'Old' }];
    store.lists.recordFetched(SECRET.list, { head: {}, outlines }, ago(0));
    expect(store.visibility.visibleFeed(SECRET.oldFeed, undefined)).toBe(SECRET.feed);
  });
});

describe('your rivers', () => {
  it('say which are private, and that only you can see them', async () => {
    const page = await pageText(adas.get('/'));
    expect(page).toContain('Only you can see these.');
    expect(page).toContain('>Private</p>');
    await adas.post('/rivers', { url: PUBLIC_LIST, slug: 'news' });
    expect(await pageText(adas.get('/'))).toContain('Anyone can see those that are not private');
  });

  it('say which womp uses one, by the name in the settings', async () => {
    const readerWomp = 'https://reader.example/auth/client.json';
    const make = (slug: string, isPrivate: boolean, madeBy: string) =>
      store.rivers.create(ada, draft(slug, `https://${slug}.example/`, isPrivate), madeBy);
    make('one', true, readerWomp);
    make('two', false, readerWomp);
    make('three', true, 'https://impostor.example/auth/client.json');
    make('four', true, 'aB3dE5');
    const config = openConfig({ READERWOMP_URL: 'https://reader.example/' });
    const named = browserOf(setup({ store, config, signIn: headerSignIn }).app, 'id-ada');
    const page = await pageText(named.get('/'));
    for (const note of [
      'Private, used by ReaderWomp',
      '>Used by ReaderWomp',
      'Private, used by impostor.example',
      'Private, used by another app',
    ])
      expect(page).toContain(note);
    const [river] = store.rivers.listFor(ada).filter(({ slug }) => slug === 'one');
    expect(await pageText(named.get(`/rivers/${river!.id}/delete`))).toContain(
      'ReaderWomp uses this river',
    );
  });
});

describe('the store', () => {
  it('asks the icon service only about the sites of public lists', () => {
    store.icons.syncSites(ago(0));
    const isPublic = Object.fromEntries(
      store.icons.due(ago(-24), 10).map((due) => [due.site, due.isPublic]),
    );
    expect(isPublic).toEqual({ 'https://secret.example': false, 'https://open.example': true });
  });

  it('keeps what only a private list says of a feed from someone else who follows it', () => {
    const url = 'https://both.example/feed.xml';
    const named = (title: string) => ({ head: {}, outlines: [{ xmlUrl: url, title }] });
    store.lists.recordFetched(SECRET.list, named(CANARY), ago(0));
    expect(store.feeds.get(url, ada)?.title).toBe(CANARY);
    store.lists.recordFetched(PUBLIC_LIST, named(''), ago(0));
    expect(JSON.stringify(store.feeds.get(url))).not.toContain(CANARY);
  });
});
