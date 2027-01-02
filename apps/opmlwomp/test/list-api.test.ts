import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { headerSignIn } from '@wompland/oidc-client/testing';
import type {
  OpmlListAddition,
  OpmlListContents,
  OpmlListFeed,
  OpmlListFolder,
  OpmlListRefusal,
  OpmlListSummary,
} from '@wompland/domain';

import { loadConfig } from '../src/config.ts';
import { MAX_FEEDS, MAX_FOLDERS } from '../src/db/lists.ts';
import { Store } from '../src/db/store.ts';
import { DiscoveryError, type Discovery } from '../src/discover/discover.ts';
import { createApp } from '../src/http/app.ts';
import { readOpml } from '../src/opml/read-opml.ts';
import { ownerId } from '../src/owner.ts';
import { feed, listAt } from './support.ts';

const ORIGIN = 'http://localhost';
const BOTH = 'opmlwomp.lists.read opmlwomp.lists.write';

let store: Store;
let announced: string[];
/** What is behind each address. Nothing is behind the others. */
let web: Map<string, Discovery>;
let whileLooking: () => void;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  store.usernames.recordUsername(ownerId('1'), 'ann', 100);
  announced = [];
  whileLooking = () => undefined;
  const oneFeed = (name: string): Discovery => ({ kind: 'feeds', feeds: [feed(name)] });
  web = new Map([
    ['a.example', oneFeed('a')],
    ['https://a.example/rss', oneFeed('a')],
    ['https://b.example/rss', oneFeed('b')],
    ['many.example', { kind: 'feeds', feeds: [feed('a'), feed('b')] }],
    ['lists.example/v.opml', listAt('https://lists.example/v.opml')],
    ['own', listAt(`${ORIGIN}/l/ann/blogs.opml`)],
  ]);
  app = createApp({
    store,
    config: loadConfig({ OPMLWOMP_OPEN: '1' }),
    discover: (address) => {
      whileLooking();
      const found = web.get(address);
      return found ? Promise.resolve(found) : Promise.reject(new DiscoveryError('No feed there.'));
    },
    signIn: headerSignIn,
    rssCloud: {
      pleaseNotifyUrl: 'https://cloud.example/pleaseNotify',
      linkHeader: () => '',
      announceChange: (path) => announced.push(path),
    },
  });
});

interface Answer<T> {
  status: number;
  body: T;
}

/** Another womp that calls for a person. */
function callerFor(person: string, scopes = BOTH) {
  return async <T = OpmlListRefusal>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Answer<T>> => {
    const response = await app.request(`/api/lists${path}`, {
      method,
      headers: { authorization: `Bearer ${scopes} for ${person}` },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text.startsWith('{') ? JSON.parse(text) : text) as T };
  };
}

const ann = callerFor('1');
const bob = callerFor('2');

async function newList(title = 'Blogs', caller = ann): Promise<string> {
  const { status, body } = await caller<OpmlListContents>('POST', '', { title });
  assert.equal(status, 201);
  return `/${body.id}`;
}

const contentsOf = async (list: string) => (await ann<OpmlListContents>('GET', list)).body;

/** Adds the feed or list at an address, and gives the feed. */
async function addFeed(list: string, address: string, folder?: object): Promise<OpmlListFeed> {
  const { body } = await ann<OpmlListAddition>('POST', `${list}/feeds`, { address, folder });
  assert.ok(body.kind === 'feed', JSON.stringify(body));
  return body.feed;
}

/** The titles of the feeds in each folder, with those in none under ''. */
async function arrangementOf(list: string): Promise<Record<string, string[]>> {
  const { folders, feeds } = await contentsOf(list);
  return Object.fromEntries(
    [{ id: null, title: '' }, ...folders].map(({ id, title }) => [
      title,
      feeds.filter(({ folderId }) => folderId === id).map((one) => one.title),
    ]),
  );
}

async function assertRefused(
  answer: Promise<Answer<OpmlListRefusal>>,
  status: number,
  error: OpmlListRefusal['error'],
): Promise<string> {
  const { status: actual, body } = await answer;
  assert.deepEqual([actual, body.error], [status, error]);
  assert.ok(body.message.length > 0);
  return body.message;
}

describe('reading lists through the API', () => {
  it('gives the person’s lists and nobody else’s', async () => {
    const list = await newList();
    await newList('Secrets', bob);
    await addFeed(list, 'a.example');
    const { body } = await ann<{ lists: OpmlListSummary[] }>('GET', '');
    assert.deepEqual(
      body.lists.map(({ updatedAt: _, ...rest }) => rest),
      [
        {
          id: list.slice(1),
          title: 'Blogs',
          slug: 'blogs',
          url: `${ORIGIN}/l/ann/blogs.opml`,
          feedCount: 1,
          private: false,
          sharedWith: [],
        },
      ],
    );
  });

  it('gives a list with its folders, feeds and included lists', async () => {
    const list = await newList();
    const inFolder = await addFeed(list, 'a.example', { title: 'News' });
    const loose = await addFeed(list, 'https://b.example/rss');
    await ann('POST', `${list}/feeds`, { address: 'lists.example/v.opml' });
    const { folders, feeds, includes, feedCount } = await contentsOf(list);
    assert.deepEqual(folders, [{ id: inFolder.folderId, title: 'News' }]);
    assert.deepEqual(feeds, [loose, inFolder]);
    assert.deepEqual(loose, {
      id: loose.id,
      title: 'b & co',
      feedUrl: 'https://b.example/rss',
      siteUrl: 'https://b.example/',
      folderId: null,
    });
    assert.equal(feedCount, 2);
    assert.deepEqual(
      includes.map(({ title, url }) => [title, url]),
      [['V & co', 'https://lists.example/v.opml']],
    );
  });

  it('is kept by no cache, also when it is refused', async () => {
    for (const path of ['', '/nothing']) {
      const { headers } = await app.request(`/api/lists${path}`, {
        headers: { authorization: `Bearer ${BOTH} for 1` },
      });
      assert.equal(headers.get('cache-control'), 'private, no-store');
      assert.match(headers.get('vary') ?? '', /Authorization/);
    }
  });
});

describe('who may use the API', () => {
  /** Every request there is, on a list with one feed and one folder. */
  async function requestsOn(
    list: string,
  ): Promise<[method: string, path: string, body?: object][]> {
    const { id, folderId } = await addFeed(list, 'a.example', { title: 'News' });
    return [
      ['GET', list],
      ['POST', `${list}/feeds`, { address: 'https://b.example/rss' }],
      ['PATCH', `${list}/feeds/${id}`, { title: 'x' }],
      ['DELETE', `${list}/feeds/${id}`],
      ['POST', `${list}/folders`, { title: 'y' }],
      ['PATCH', `${list}/folders/${folderId}`, { title: 'x' }],
      ['DELETE', `${list}/folders/${folderId}`],
    ];
  }

  it('answers for someone else’s list as for one that does not exist', async () => {
    const list = await newList();
    for (const [method, path, body] of await requestsOn(list)) {
      const missing = path.replace(list, '/nothing');
      const theirs = await bob(method, path, body);
      assert.deepEqual([theirs.status, theirs.body.error], [404, 'no-such-list'], method + path);
      assert.deepEqual(theirs, await bob(method, missing, body));
    }
    assert.deepEqual(await arrangementOf(list), { '': [], News: ['a & co'] });
  });

  it('needs one scope to read and another to write', async () => {
    const list = await newList();
    const reader = callerFor('1', 'opmlwomp.lists.read');
    const writer = callerFor('1', 'opmlwomp.lists.write');
    const requests: [string, string, object?][] = [
      ['GET', ''],
      ['POST', '', { title: 'More' }],
      ...(await requestsOn(list)),
    ];
    for (const [method, path, body] of requests) {
      const [allowed, refused] = method === 'GET' ? [reader, writer] : [writer, reader];
      assert.equal((await refused(method, path, body)).status, 403, method + path);
      assert.ok((await allowed(method, path, body)).status < 300, method + path);
    }
  });

  it('takes no session in place of a token', async () => {
    const response = await app.request('/api/lists', { headers: { 'x-person': '1 ann 100' } });
    assert.equal(response.status, 401);
  });

  it('does not reach a feed or folder of another list', async () => {
    const other = await newList('Other');
    const { id, folderId } = await addFeed(other, 'a.example', { title: 'News' });
    const list = await newList();
    const mine = await addFeed(list, 'https://b.example/rss');
    const move = { folder: { id: folderId } };
    await assertRefused(ann('PATCH', `${list}/feeds/${id}`, {}), 404, 'no-such-feed');
    await assertRefused(ann('PATCH', `${list}/feeds/${mine.id}`, move), 404, 'no-such-folder');
    await ann('DELETE', `${list}/feeds/${id}`);
    await ann('DELETE', `${list}/folders/${folderId}`);
    assert.deepEqual(await arrangementOf(other), { '': [], News: ['a & co'] });
  });
});

describe('creating a list through the API', () => {
  it('makes the slug from the title, or takes the one given', async () => {
    const made = await ann<OpmlListContents>('POST', '', { title: 'Écoles & Blogs' });
    assert.equal(made.body.url, `${ORIGIN}/l/ann/ecoles-blogs.opml`);
    const given = await ann<OpmlListContents>('POST', '', { title: 'Blogs', slug: 'mine' });
    assert.equal(given.body.slug, 'mine');
  });

  it('gives the same list when it is asked again', async () => {
    const list = await newList();
    const again = await ann<OpmlListContents>('POST', '', { title: 'Blogs' });
    assert.deepEqual([again.status, `/${again.body.id}`], [200, list]);
  });

  it('refuses what the form refuses', async () => {
    await newList();
    const taken = ann('POST', '', { title: 'Other', slug: 'blogs' });
    assert.match(await assertRefused(taken, 409, 'taken'), /already have a list/);
    for (const body of [{ title: ' ' }, { title: 'x', slug: '../x' }, { title: '日本' }, {}, '{']) {
      await assertRefused(ann('POST', '', body), 400, 'invalid-request');
    }
  });
});

describe('adding a feed through the API', () => {
  let list: string;
  beforeEach(async () => {
    list = await newList();
  });
  const add = (address: string, folder?: object) =>
    ann<OpmlListAddition>('POST', `${list}/feeds`, { address, folder });

  it('adds the feed behind any address, once', async () => {
    const first = await add('a.example');
    const again = await add('a.example');
    assert.deepEqual([first.status, again.status], [201, 200]);
    assert.ok(first.body.kind === 'feed');
    assert.equal(first.body.outcome, 'added');
    assert.deepEqual(again.body, { ...first.body, outcome: 'kept' });
    assert.equal(announced.length, 1);
  });

  it('gives the feed again while its site is down', async () => {
    const { id, feedUrl } = await addFeed(list, 'a.example');
    web.clear();
    assert.equal((await addFeed(list, feedUrl)).id, id);
  });

  it('puts it in a folder named by title, which it makes only when that is needed', async () => {
    const { folderId } = await addFeed(list, 'a.example', { title: ' News ' });
    assert.equal(
      (await addFeed(list, 'https://b.example/rss', { title: 'News' })).folderId,
      folderId,
    );
    assert.equal((await addFeed(list, 'a.example', { title: 'Other' })).folderId, folderId);
    assert.deepEqual(await arrangementOf(list), { '': [], News: ['a & co', 'b & co'] });
  });

  it('files a feed that the list has in no folder', async () => {
    const { id } = await addFeed(list, 'a.example');
    const { body } = await add('a.example', { title: 'News' });
    assert.ok(body.kind === 'feed');
    assert.deepEqual([body.outcome, body.feed.id], ['filed', id]);
  });

  it('gives the choices when there are several, and adds nothing', async () => {
    const { status, body } = await add('many.example', { title: 'News' });
    assert.equal(status, 200);
    assert.ok(body.kind === 'choices');
    assert.deepEqual(
      body.choices.map(({ feedUrl }) => feedUrl),
      ['https://a.example/rss', 'https://b.example/rss'],
    );
    assert.deepEqual(await arrangementOf(list), { '': [] });
    assert.deepEqual(announced, []);
    await addFeed(list, body.choices[1]?.feedUrl ?? '');
    assert.deepEqual(await arrangementOf(list), { '': ['b & co'] });
  });

  it('includes a list, once, but never the list itself', async () => {
    const first = await add('lists.example/v.opml');
    const again = await add('lists.example/v.opml');
    assert.ok(first.body.kind === 'include');
    assert.deepEqual([first.status, first.body.outcome], [201, 'added']);
    assert.deepEqual(again, { status: 200, body: { ...first.body, outcome: 'kept' } });
    await assertRefused(ann('POST', `${list}/feeds`, { address: 'own' }), 422, 'includes-itself');
  });

  it('says why when there is nothing to add, or no such folder', async () => {
    const nothing = ann('POST', `${list}/feeds`, { address: 'nothing.example' });
    assert.equal(await assertRefused(nothing, 422, 'nothing-found'), 'No feed there.');
    const lost = ann('POST', `${list}/feeds`, { address: 'a.example', folder: { id: 'x' } });
    await assertRefused(lost, 404, 'no-such-folder');
    const blank = ann('POST', `${list}/feeds`, { address: 'a.example', folder: { title: ' ' } });
    await assertRefused(blank, 400, 'invalid-request');
  });

  it('answers 404 when the list is deleted while it looks', async () => {
    whileLooking = () => store.lists.delete(store.lists.getOwned(ownerId('1'), list.slice(1)));
    const late = ann('POST', `${list}/feeds`, { address: 'a.example' });
    await assertRefused(late, 404, 'no-such-list');
  });

  it('refuses one feed or folder too many, and changes nothing', async () => {
    const stored = store.lists.getOwned(ownerId('1'), list.slice(1));
    const names = (count: number) => Array.from({ length: count }, (_, n) => `f${n}`);
    store.lists.addFeeds(stored, names(MAX_FEEDS).map(feed));
    const full = ann('POST', `${list}/feeds`, { address: 'a.example', folder: { title: 'New' } });
    assert.match(await assertRefused(full, 409, 'list-full'), /5,000 feeds/);
    assert.deepEqual((await contentsOf(list)).folders, []);
    for (const title of names(MAX_FOLDERS)) store.lists.createFolder(stored, title);
    await assertRefused(ann('POST', `${list}/folders`, { title: 'New' }), 409, 'list-full');
  });
});

describe('changing a feed through the API', () => {
  let list: string;
  let path: string;
  beforeEach(async () => {
    list = await newList();
    path = `${list}/feeds/${(await addFeed(list, 'a.example', { title: 'News' })).id}`;
    announced = [];
  });
  const change = (changes: object) => ann<OpmlListFeed>('PATCH', path, changes);

  it('changes only what it is given, and keeps the id', async () => {
    const renamed = await change({ title: ' My  A ' });
    assert.equal(renamed.body.title, 'My A');
    assert.deepEqual(await arrangementOf(list), { '': [], News: ['My A'] });
    const moved = await change({ folder: { title: 'Friends' } });
    assert.equal(moved.body.id, renamed.body.id);
    assert.deepEqual(await arrangementOf(list), { '': [], News: [], Friends: ['My A'] });
    assert.equal((await change({ folder: null })).body.folderId, null);
    assert.equal(announced.length, 3);
  });

  it('changes and announces nothing when it is asked again', async () => {
    await change({ title: 'My A', folder: null });
    const before = await contentsOf(list);
    await change({ title: 'My A', folder: null });
    assert.deepEqual(await contentsOf(list), before);
    assert.equal(announced.length, 1);
  });

  it('refuses a blank title and what it does not take', async () => {
    for (const body of [{ title: ' ' }, { folder: {} }, { folder: 'News' }, { title: 1 }, 'x']) {
      await assertRefused(ann('PATCH', path, body), 400, 'invalid-request');
    }
  });

  it('removes a feed, and does no harm when asked again', async () => {
    assert.equal((await ann('DELETE', path)).status, 204);
    assert.equal((await ann('DELETE', path)).status, 204);
    assert.deepEqual((await contentsOf(list)).feeds, []);
    assert.equal(announced.length, 1);
  });
});

describe('folders through the API', () => {
  let list: string;
  let folder: OpmlListFolder;
  beforeEach(async () => {
    list = await newList();
    await addFeed(list, 'a.example', { title: 'News' });
    folder = (await contentsOf(list)).folders[0] ?? assert.fail();
    announced = [];
  });

  it('makes a folder, and gives the same one when asked again', async () => {
    const first = await ann<OpmlListFolder>('POST', `${list}/folders`, { title: 'Friends' });
    const again = await ann<OpmlListFolder>('POST', `${list}/folders`, { title: 'Friends' });
    assert.deepEqual([first.status, again.status], [201, 200]);
    assert.deepEqual(again.body, first.body);
    assert.equal(announced.length, 1);
  });

  it('renames a folder, which keeps its id and feeds, but not to a title in use', async () => {
    const path = `${list}/folders/${folder.id}`;
    const renamed = await ann<OpmlListFolder>('PATCH', path, { title: 'Daily' });
    assert.deepEqual(renamed.body, { id: folder.id, title: 'Daily' });
    assert.deepEqual(await arrangementOf(list), { '': [], Daily: ['a & co'] });
    await ann('POST', `${list}/folders`, { title: 'Friends' });
    await assertRefused(ann('PATCH', path, { title: 'Friends' }), 409, 'taken');
  });

  it('deletes a folder but keeps its feeds, and does no harm when asked again', async () => {
    const path = `${list}/folders/${folder.id}`;
    for (const _ of [1, 2]) assert.equal((await ann('DELETE', path)).status, 204);
    assert.deepEqual(await arrangementOf(list), { '': ['a & co'] });
    assert.deepEqual(announced, ['/l/ann/blogs.opml']);
  });

  it('shows readers of the list what changed', async () => {
    await ann('PATCH', `${list}/folders/${folder.id}`, { title: 'Daily' });
    const { folders } = readOpml(await (await app.request('/l/ann/blogs.opml')).text());
    assert.deepEqual(
      folders.map(({ title }) => title),
      ['Daily'],
    );
  });
});
