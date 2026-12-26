import { Hono } from 'hono';

import { openStore } from '../../src/db/store.ts';
import { createApp, type AppDeps } from '../../src/http/app.ts';
import { LOCAL_OWNER } from '../../src/owner.ts';
import type { ParsedItem } from '../../src/types.ts';
import { openConfig } from './config.ts';

export const LIST = 'https://example.com/list.opml';
export const OTHER = 'https://elsewhere.example/list.opml';
export const A = 'https://a.example/feed.xml';
export const B = 'https://b.example/feed.xml';
export const EMPTY = 'https://empty.example/feed.xml';
export const BUSY = 'https://busy.example/feed.xml';
export const HOUR = 3_600_000;

export const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

export function seed() {
  const store = openStore(':memory:');
  store.rivers.create(LOCAL_OWNER, {
    opmlUrl: LIST,
    slug: 'example',
    title: 'Example <list>',
    description: 'Ours',
    isPrivate: false,
  });
  store.rivers.create(LOCAL_OWNER, {
    opmlUrl: OTHER,
    slug: 'other',
    title: null,
    description: null,
    isPrivate: false,
  });
  store.lists.sync(store.rivers.opmlUrls(), '2026-11-01T00:00:00.000Z');
  store.lists.recordFetched(
    LIST,
    {
      head: { title: 'Head title', 'source:cloud': 'https://rpc.example/pleaseNotify' },
      outlines: [
        { xmlUrl: A, title: 'A', htmlUrl: 'https://a.example/' },
        { xmlUrl: B, title: 'B' },
        { xmlUrl: EMPTY, title: 'Empty' },
        { xmlUrl: BUSY, title: 'Busy' },
      ],
    },
    ago(100),
  );
  const fetched = (feedUrl: string, items: ParsedItem[]) =>
    store.feeds.recordFetched(
      feedUrl,
      { title: `${feedUrl} title`, items },
      { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) },
    );
  fetched(A, [
    { guid: 'a1', title: 'A newest', pubDate: ago(1) },
    { guid: 'a2', title: 'A oldest', pubDate: ago(3) },
    { guid: 'a3', title: 'A last week', pubDate: ago(200) },
  ]);
  fetched(B, [{ guid: 'b1', title: 'B middle', pubDate: ago(2) }]);
  fetched(
    BUSY,
    Array.from({ length: 105 }, (_, i) => ({ guid: `x${i}`, pubDate: ago(100 + i) })),
  );
  return store;
}

export function setup(overrides: Partial<AppDeps> = {}) {
  const store = overrides.store ?? seed();
  const push = new Hono().post('/rsscloud', (c) => c.text('pushed'));
  const deps: AppDeps = {
    store,
    config: openConfig({}),
    push: {
      routes: push,
      syncList: async () => {},
      syncFeed: async () => {},
      drop: async () => {},
      renewDue: async () => {},
    },
    syncLists: () => store.lists.sync(store.rivers.opmlUrls(), ago(0)),
    readList: () => Promise.resolve(),
    readNewFeed: () => Promise.resolve(),
    listChanged: () => {},
    ...overrides,
  };
  return { ...createApp(deps), deps };
}

export const q = encodeURIComponent;

export async function getJson(path: string, init?: RequestInit) {
  const res = await setup().app.request(path, init);
  return { res, body: (await res.json()) as unknown };
}
