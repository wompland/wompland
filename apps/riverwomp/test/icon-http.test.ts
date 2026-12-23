import { expect, it } from 'vitest';

import { LOCAL_OWNER } from '../src/owner.ts';
import { A, ago, B, EMPTY, q, seed, setup } from './support/http-app.ts';
import { PNG, PNG_ICON } from './support/icons.ts';

const SOON = ago(-1);

/** A's site has an icon, B's has none, and EMPTY's has not answered yet. */
function setupIcons() {
  const store = seed();
  store.icons.syncSites(ago(0));
  store.icons.record('https://a.example', { kind: 'image', image: PNG_ICON }, SOON);
  store.icons.record('https://b.example', { kind: 'none' }, SOON);
  store.icons.record('https://empty.example', { kind: 'failed' }, SOON);
  return setup({ store });
}

const iconOf = (feedUrl: string, init?: RequestInit) =>
  setupIcons().app.request(`/api/icon?url=${q(feedUrl)}`, init);

it('serves the icon of a feed’s site, for browsers to keep a day', async () => {
  const res = await iconOf(A);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('image/png');
  expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
  expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);

  const again = await iconOf(A, { headers: { 'if-none-match': res.headers.get('etag')! } });
  expect(again.status).toBe(304);
});

it('lets an icon opened by itself do nothing', async () => {
  const { headers } = await iconOf(A);
  expect(headers.get('x-content-type-options')).toBe('nosniff');
  expect(headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
});

it('tells a site without an icon from one that has not answered', async () => {
  const none = await iconOf(B);
  expect(none.status).toBe(204);
  expect(none.headers.get('cache-control')).toBe('public, max-age=86400');
  const unknown = await iconOf(EMPTY);
  expect(unknown.status).toBe(202);
  expect(unknown.headers.get('cache-control')).toBe('no-store');
});

it('answers 404 for a feed no river has, even one whose site it knows', async () => {
  expect((await iconOf('https://a.example/other.xml')).status).toBe(404);
  expect((await iconOf('https://stranger.example/feed.xml')).status).toBe(404);
});

it('stops serving an icon when the last river with the feed goes', async () => {
  const { app, deps } = setupIcons();
  for (const river of deps.store.rivers.listFor(LOCAL_OWNER))
    deps.store.rivers.delete(LOCAL_OWNER, river.id);
  deps.syncLists();
  expect((await app.request(`/api/icon?url=${q(A)}`)).status).toBe(404);
});

it('knows a feed by the address it had before it moved', async () => {
  const { app, deps } = setupIcons();
  deps.store.feedAliases.move(A, 'https://a.example/new.xml', new Set());
  expect((await app.request(`/api/icon?url=${q(A)}`)).status).toBe(200);
});

it('asks for the url', async () => {
  expect((await setupIcons().app.request('/api/icon')).status).toBe(400);
});
