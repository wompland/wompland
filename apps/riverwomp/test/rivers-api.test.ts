import { headerSignIn } from '@wompland/oidc-client/testing';
import type { NewRiver, RiverSummary } from '@wompland/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { ownerId } from '../src/owner.ts';
import { openConfig } from './support/config.ts';
import { ago, setup } from './support/http-app.ts';
import { draft, setPrivate } from './support/private-river.ts';

const LIST = 'https://lists.example/reading.opml';
const READER = 'https://reader.example/auth/client.json';
const ada = ownerId('id-ada');
const bob = ownerId('id-bob');

let store: Store;
let syncLists: ReturnType<typeof vi.fn<() => void>>;
let app: ReturnType<typeof setup>['app'];

beforeEach(() => {
  store = openStore(':memory:');
  store.usernames.recordUsername(ada, 'ada', 100);
  syncLists = vi.fn(() => store.lists.sync(store.rivers.opmlUrls(), ago(0)));
  const config = openConfig({
    APP_URL: 'https://river.example',
    READERWOMP_URL: 'https://reader.example',
  });
  ({ app } = setup({ store, config, syncLists, signIn: headerSignIn }));
});

interface Call {
  person?: string;
  womp?: string;
  scope?: string;
}
/** What a womp gets for a person. A refused token has no JSON. */
async function call(method: string, path: string, body?: unknown, as: Call = {}) {
  const { person = 'id-ada', womp = READER } = as;
  const scope = as.scope ?? `riverwomp.rivers.${method === 'GET' ? 'read' : 'write'}`;
  const res = await app.request(`/api/rivers${path}`, {
    method,
    headers: { authorization: `Bearer ${scope} for ${person} from ${womp}` },
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: (res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as unknown,
  };
}
const make = async (river: NewRiver, as?: Call) => {
  const { status, body } = await call('POST', '', river, as);
  return { status, river: body as RiverSummary };
};

describe('making a river', () => {
  it('makes a private one that says which womp made it, and has its list read', async () => {
    const { status, river } = await make({ listUrl: LIST, title: 'Reading', description: 'Mine' });
    expect(status).toBe(201);
    expect(river).toEqual({
      id: expect.any(String),
      title: 'Reading',
      url: 'https://river.example/r/ada/reading/',
      listUrl: LIST,
      private: true,
      list: { state: 'unread' },
      madeBy: { name: 'ReaderWomp' },
      removable: true,
    });
    expect(store.rivers.getOwned(ada, river.id)).toMatchObject({ description: 'Mine' });
    expect(syncLists).toHaveBeenCalledOnce();
    expect((await app.request('/r/ada/reading/')).status).toBe(404);
  });

  it('gives the same river when it is asked again, whichever womp asks', async () => {
    const { river } = await make({ listUrl: LIST });
    expect(await make({ listUrl: ` ${LIST} `, title: 'Other' })).toEqual({ status: 200, river });
    const other = await make({ listUrl: LIST }, { womp: 'other' });
    expect(other).toEqual({ status: 200, river: { ...river, removable: false } });
    expect(store.rivers.listFor(ada)).toHaveLength(1);
  });

  it.each([true, false])(
    'gives the one the person made, private %s, as it is',
    async (isPrivate) => {
      const { id } = store.rivers.create(ada, draft('mine', LIST, isPrivate));
      expect(await make({ listUrl: LIST })).toMatchObject({
        status: 200,
        river: { id, private: isPrivate, madeBy: null, removable: false },
      });
    },
  );

  it('does not count someone else’s river', async () => {
    store.rivers.create(bob, draft('mine', LIST));
    expect((await make({ listUrl: LIST })).status).toBe(201);
  });

  it('finds a slug that is free, made from the address when there is no title', async () => {
    store.rivers.create(ada, draft('reading', 'https://a.example/'));
    store.rivers.create(ada, draft('reading-2', 'https://b.example/', true));
    const slugOf = async (river: NewRiver) => (await make(river)).river.url.split('/').at(-2);
    expect(await slugOf({ listUrl: LIST, title: 'Reading' })).toBe('reading-3');
    expect(await slugOf({ listUrl: 'https://c.example/x.opml' })).toBe('c-example-x');
    expect(await slugOf({ listUrl: 'https://[::1]/', title: '日本' })).toBe('1');
    const long = 'x'.repeat(100);
    expect(await slugOf({ listUrl: 'https://d.example/', title: long })).toBe('x'.repeat(60));
    expect(await slugOf({ listUrl: 'https://e.example/', title: long })).toBe(
      `${'x'.repeat(58)}-2`,
    );
  });

  it.each<[string, unknown]>([
    ['what is not JSON', 'nonsense'],
    ['no address', { title: 'x' }],
    ['a title that is not text', { listUrl: LIST, title: 3 }],
    ['an address that is not on the web', { listUrl: 'file:///etc/passwd' }],
    ['a password in the address', { listUrl: 'https://a:b@lists.example/' }],
    ['a title that is too long', { listUrl: LIST, title: 'x'.repeat(201) }],
  ])('refuses %s', async (_what, body) => {
    const answer = await call('POST', '', body);
    expect(answer).toMatchObject({
      status: 400,
      body: { error: 'invalid-request', message: expect.stringMatching(/\.$/) },
    });
    expect(store.rivers.listFor(ada)).toEqual([]);
  });

  it('refuses a body that is too large', async () => {
    const answer = await call('POST', '', { listUrl: LIST, title: 'x'.repeat(70_000) });
    expect(answer).toMatchObject({ status: 413, body: { error: 'too-large' } });
  });
});

describe('reading rivers', () => {
  it('lists the person’s own, public ones too, oldest first', async () => {
    store.rivers.create(ada, draft('open', 'https://a.example/'));
    const { river } = await make({ listUrl: LIST });
    store.rivers.create(bob, draft('bobs', LIST));
    const { body, headers } = await call('GET', '');
    expect((body as { rivers: RiverSummary[] }).rivers.map(({ listUrl }) => listUrl)).toEqual([
      'https://a.example/',
      LIST,
    ]);
    expect((await call('GET', `/${river.id}`)).body).toEqual(river);
    expect(headers.get('cache-control')).toBe('private, no-store');
    expect(headers.get('access-control-allow-origin')).toBeNull();
  });

  it('answers 404 for someone else’s as for none', async () => {
    const { id } = store.rivers.create(bob, draft('bobs', LIST, true));
    const theirs = await call('GET', `/${id}`);
    expect(theirs).toMatchObject({ status: 404, body: { error: 'no-such-river' } });
    expect((await call('GET', '/none')).body).toEqual(theirs.body);
  });
});

describe('removing a river', () => {
  it('works for one the womp made, and again when it is gone', async () => {
    const { river } = await make({ listUrl: LIST });
    syncLists.mockClear();
    expect((await call('DELETE', `/${river.id}`)).status).toBe(204);
    expect((await call('DELETE', `/${river.id}`)).status).toBe(204);
    expect(store.lists.urls()).toEqual([]);
  });

  it('leaves a river that the womp did not make', async () => {
    const mine = store.rivers.create(ada, draft('mine', 'https://a.example/', true));
    const { river } = await make({ listUrl: LIST }, { womp: 'other' });
    for (const id of [mine.id, river.id]) {
      const answer = await call('DELETE', `/${id}`);
      expect(answer).toMatchObject({ status: 409, body: { error: 'not-removable' } });
    }
    expect(store.rivers.listFor(ada)).toHaveLength(2);
  });

  it('leaves one that the person has made public, or given another list', async () => {
    const { river } = await make({ listUrl: LIST, title: 'one' });
    setPrivate(store, ada, 'one', false);
    expect((await call('DELETE', `/${river.id}`)).status).toBe(409);
    const stored = store.rivers.getOwned(ada, river.id);
    store.rivers.update(ada, river.id, { ...stored, isPrivate: true, opmlUrl: `${LIST}?2` });
    expect((await call('DELETE', `/${river.id}`)).status).toBe(409);
  });

  it('does nothing to someone else’s, and does not say that it is there', async () => {
    const { river } = await make({ listUrl: LIST }, { person: 'id-bob' });
    expect((await call('DELETE', `/${river.id}`)).status).toBe(204);
    expect(store.rivers.listFor(bob)).toHaveLength(1);
  });
});

it('needs the scope that each request is for', async () => {
  for (const [method, scope] of [
    ['GET', 'riverwomp.rivers.write'],
    ['POST', 'riverwomp.rivers.read'],
  ] as const) {
    expect((await call(method, '', undefined, { scope })).status).toBe(403);
  }
  const signedIn = await app.request('/api/rivers', { headers: { 'x-person': 'id-ada' } });
  expect(signedIn.status).toBe(401);
});
