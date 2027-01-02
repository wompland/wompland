import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, it } from 'node:test';

import { headerSignIn } from '@wompland/oidc-client/testing';
import type {
  OpmlListContents,
  OpmlListRefusal,
  OpmlListSummary,
  PublishedOpmlList,
  Url,
} from '@wompland/domain';

import { loadConfig } from '../src/config.ts';
import { Store } from '../src/db/store.ts';
import { createApp } from '../src/http/app.ts';
import { ownerId } from '../src/owner.ts';
import { feed } from './support.ts';

const ORIGIN = 'http://localhost';
const RIVER = 'https://river.example';
const BLOGS = '/l/ann/blogs.opml';
const ANN = { 'x-person': '1 ann 100' };
const BOB = { 'x-person': '2 bob 100' };
const ownToken = (womp: string) => ({
  authorization: `Bearer opmlwomp.shared-lists.read from ${womp}`,
});

let store: Store;
/** The paths that the public rssCloud server was told of. */
let pinged: string[];
/** The womps that were told of a list, with its path. */
let notices: string[];
/** The addresses that RiverWomp was asked about. */
let asked: Url[];
let app: ReturnType<typeof createApp>;
/** The path of Ann's list “Blogs”, which has one feed. */
let blogs: string;

function start(settings: Record<string, string> = {}, signIn = headerSignIn): void {
  app = createApp({
    store,
    config: loadConfig({
      OPMLWOMP_OPEN: '1',
      RIVERWOMP_URL: RIVER,
      RIVERWOMP_CLIENT_ID: 'riverwomp',
      ...settings,
    }),
    discover: () => Promise.reject(new Error('Not used')),
    findProblems: (urls) => {
      asked.push(...urls);
      return Promise.resolve([]);
    },
    signIn,
    rssCloud: {
      pleaseNotifyUrl: 'https://cloud.example/pleaseNotify',
      linkHeader: (path) => `<https://cloud.example/websub>; rel="hub", <${path}>; rel="self"`,
      announceChange: (path) => pinged.push(path),
    },
    notifyWomp: ({ name }, path) => notices.push(`${name} ${path}`),
  });
}

beforeEach(async () => {
  store = new Store(':memory:');
  pinged = [];
  notices = [];
  asked = [];
  start();
  blogs = await newList('Blogs');
  pinged = [];
});

async function post(path: string, form: Record<string, string> = {}, person = ANN) {
  const response = await app.request(path, {
    method: 'POST',
    headers: { ...person, origin: ORIGIN },
    body: new URLSearchParams(form),
  });
  return {
    status: response.status,
    location: response.headers.get('location') ?? '',
    text: await response.text(),
  };
}

const addFeed = (list: string, name = 'a') =>
  post(`${list}/feeds`, { feed: JSON.stringify(feed(name)) });

async function newList(title: string): Promise<string> {
  const { location } = await post('/lists', { title, slug: '' });
  await addFeed(location);
  return location;
}

const pageOf = async (list: string) => (await app.request(list, { headers: ANN })).text();
const share = (list = blogs) => post(`${list}/share`, { womp: RIVER });
const stopSharing = (list = blogs) => post(`${list}/stop-sharing`, { womp: RIVER });

/** Everything about an answer that someone could compare with another. */
async function answerAt(path: string, headers: Record<string, string> = {}, method = 'GET') {
  const response = await app.request(path, { headers, method });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: await response.text(),
  };
}

describe('the address of a private list', () => {
  beforeEach(() => post(`${blogs}/private`));

  it('answers like one where there never was a list, whoever asks and however', async () => {
    store.usernames.recordUsername(ownerId('1'), 'anna', 200);
    for (const headers of [
      {},
      BOB,
      ownToken('riverwomp'),
      ownToken('other'),
      { 'if-none-match': '*' },
    ]) {
      for (const method of ['GET', 'HEAD']) {
        for (const name of ['ann', 'anna', 'ANN', '1']) {
          const answer = await answerAt(`/l/${name}/blogs.opml`, headers, method);
          assert.equal(answer.status, 404);
          assert.deepEqual(answer, await answerAt(`/l/${name}/none.opml`, headers, method));
        }
      }
    }
  });

  it('gives the list to its owner, and lets nothing store it or follow it', async () => {
    const { status, headers, body } = await answerAt(BLOGS, ANN);
    assert.equal(status, 200);
    assert.match(body, /https:\/\/a\.example\/rss/);
    assert.equal(headers['cache-control'], 'private, no-store');
    assert.equal(headers.link, undefined);
    assert.doesNotMatch(body, /cloud/);
  });

  it('gives the list and its owner to a womp it is shared with, also at an old username', async () => {
    await share();
    store.usernames.recordUsername(ownerId('1'), 'anna', 200);
    for (const path of ['/l/anna/blogs.opml', BLOGS]) {
      const { status, headers, body } = await answerAt(path, ownToken('riverwomp'));
      assert.equal(status, 200);
      assert.match(body, /https:\/\/a\.example\/rss/);
      assert.equal(headers['wompland-owner'], '1');
      assert.equal(headers['cache-control'], 'private, no-store');
      assert.equal(headers.vary, 'Authorization');
      assert.equal(headers.link, undefined);
      assert.doesNotMatch(body, /cloud/);
    }
    assert.equal((await answerAt(BLOGS, ownToken('other'))).status, 404);
    assert.equal((await answerAt(BLOGS)).status, 404);
  });

  it('names the owner in a 304 too', async () => {
    await share();
    const { headers } = await answerAt(BLOGS, ownToken('riverwomp'));
    const again = await answerAt(BLOGS, {
      ...ownToken('riverwomp'),
      'if-none-match': headers.etag ?? '',
    });
    assert.equal(again.status, 304);
    assert.equal(again.headers['wompland-owner'], '1');
    assert.equal(again.headers['cache-control'], 'private, no-store');
    assert.equal(
      (await answerAt(BLOGS, { 'if-none-match': headers.etag ?? '' })).status,
      404,
      'the tag alone opens nothing',
    );
  });

  it('refuses a womp after its share ends, and after it leaves the settings', async () => {
    await share();
    await stopSharing();
    assert.equal((await answerAt(BLOGS, ownToken('riverwomp'))).status, 404);
    await share();
    start({ RIVERWOMP_CLIENT_ID: '' });
    assert.equal((await answerAt(BLOGS, ownToken('riverwomp'))).status, 404);
  });
});

describe('a token at the address of a list', () => {
  it('that is not good gets 401 whether the list is public, private or missing', async () => {
    const secret = await newList('Secret');
    await post(`${secret}/private`);
    const paths = [BLOGS, '/l/ann/secret.opml', '/l/ann/none.opml'];
    const answers = await Promise.all(
      paths.map((path) => answerAt(path, { authorization: 'Bearer bad' })),
    );
    assert.deepEqual(
      answers.map(({ status }) => status),
      [401, 401, 401],
    );
    assert.deepEqual(answers[1], answers[0]);
    assert.deepEqual(answers[2], answers[0]);
  });

  it('gets a public list at an old username without a redirect, and no owner', async () => {
    store.usernames.recordUsername(ownerId('1'), 'anna', 200);
    const { status, headers } = await answerAt(BLOGS, ownToken('riverwomp'));
    assert.equal(status, 200);
    assert.equal(headers['wompland-owner'], undefined);
  });
});

describe('switching between public and private', () => {
  it('says what each means, and warns of copies before a list is made private', async () => {
    assert.match(await pageOf(blogs), /Anyone with the address can read this list/);
    assert.match(await pageOf(`${blogs}/private`), /Copies may already exist elsewhere/);
    await post(`${blogs}/private`);
    assert.match(await pageOf(blogs), /Only you and the apps you choose can read this list/);
    assert.match(await pageOf('/'), /Private · 1 feed</);
  });

  it('keeps everything about the list, and whom it is shared with', async () => {
    await share();
    const before = await answerAt(BLOGS);
    await post(`${blogs}/private`);
    await post(`${blogs}/public`);
    assert.deepEqual(await answerAt(BLOGS), before);
    await post(`${blogs}/private`);
    assert.equal((await answerAt(BLOGS, ownToken('riverwomp'))).status, 200);
  });

  it('is only for the owner of the list', async () => {
    assert.equal((await post(`${blogs}/private`, {}, BOB)).status, 404);
    assert.equal((await answerAt(BLOGS)).status, 200);
    await post(`${blogs}/private`);
    assert.equal((await post(`${blogs}/public`, {}, BOB)).status, 404);
    assert.equal((await post(`${blogs}/share`, { womp: RIVER }, BOB)).status, 404);
    assert.equal((await answerAt(BLOGS, ownToken('riverwomp'))).status, 404);
  });

  it('keeps the slug of a private list taken', async () => {
    await post(`${blogs}/private`);
    assert.equal((await post('/lists', { title: 'Blogs', slug: '' })).status, 409);
  });
});

describe('telling readers of a change', () => {
  it('pings the public server only while the list is public', async () => {
    await post(`${blogs}/private`);
    await addFeed(blogs, 'b');
    await post(blogs, { title: 'Hidden', slug: 'hidden' });
    assert.deepEqual(pinged, []);
    await post(`${blogs}/public`);
    assert.deepEqual(pinged, ['/l/ann/hidden.opml']);
  });

  it('tells the womps that a list is shared with, and no others', async () => {
    await post(`${blogs}/private`);
    await addFeed(blogs, 'b');
    assert.deepEqual(notices, []);
    await share();
    await addFeed(blogs, 'c');
    assert.deepEqual(notices, Array(2).fill(`RiverWomp ${BLOGS}`));
  });

  it('tells a womp when its share starts and ends, once each', async () => {
    await post(`${blogs}/private`);
    await share();
    await share();
    assert.equal(notices.length, 1);
    await stopSharing();
    await stopSharing();
    assert.equal(notices.length, 2);
  });

  it('tells the womps when the list is switched or deleted', async () => {
    await share();
    notices = [];
    await post(`${blogs}/private`);
    await post(`${blogs}/public`);
    await post(`${blogs}/delete`);
    assert.deepEqual(notices, Array(3).fill(`RiverWomp ${BLOGS}`));
  });
});

describe('the page of a private list', () => {
  beforeEach(() => post(`${blogs}/private`));

  it('shows which womps can read it, and can stop each', async () => {
    assert.match(await pageOf(blogs), /cannot read this list[\s\S]*Let RiverWomp read it/);
    await share();
    assert.match(await pageOf(blogs), /can read this list[\s\S]*Stop RiverWomp/);
  });

  it('offers and asks no womp when the sign-in server cannot connect them', async () => {
    await share();
    start({}, { ...headerSignIn, connectsWomps: false });
    asked = [];
    const page = await pageOf(blogs);
    assert.match(page, /Only you can read this list/);
    assert.doesNotMatch(page, /RiverWomp/);
    assert.deepEqual(asked, []);
  });

  it('offers no womp when the settings name none', async () => {
    start({ RIVERWOMP_CLIENT_ID: '' });
    await share();
    const page = await pageOf(blogs);
    assert.match(page, /Only you can read this list/);
    assert.doesNotMatch(page, /RiverWomp/);
  });

  it('asks RiverWomp about its feeds only when RiverWomp may read it', async () => {
    await pageOf(blogs);
    assert.deepEqual(asked, []);
    await share();
    await pageOf(blogs);
    assert.deepEqual(asked, [feed('a').feedUrl]);
  });
});

describe('private lists for other womps', () => {
  const call = async <T>(method: string, path: string, scope: string, body?: object) => {
    const response = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${scope} for 1 from riverwomp` },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const create = (body: object) =>
    call<OpmlListContents & OpmlListRefusal>('POST', '/api/lists', 'opmlwomp.lists.write', body);
  const shareWith = (id: string, url: string, scope = 'opmlwomp.lists.share') =>
    call<OpmlListRefusal>('POST', `/api/lists/${id}/shares`, scope, { url });
  const named = async () => {
    const { body } = await call<{ lists: PublishedOpmlList[] }>(
      'GET',
      '/shared/opml-lists',
      'opmlwomp.titles.read',
    );
    return body.lists.map(({ title, private: isPrivate }) => [title, isPrivate]);
  };

  it('are named only to a womp that a list is shared with, and marked as private', async () => {
    assert.deepEqual(await named(), [['Blogs', undefined]]);
    await post(`${blogs}/private`);
    assert.deepEqual(await named(), []);
    await share();
    assert.deepEqual(await named(), [['Blogs', true]]);
  });

  it('can be made and shared, and say who reads them', async () => {
    const { status, body } = await create({ title: 'Reading', private: true });
    assert.deepEqual([status, body.private, body.sharedWith], [201, true, []]);
    assert.equal((await answerAt('/l/ann/reading.opml')).status, 404);
    assert.deepEqual(
      [await shareWith(body.id, RIVER), await shareWith(body.id, `${RIVER}/`)],
      [201, 200].map((answered) => ({
        status: answered,
        body: { name: 'RiverWomp', url: RIVER },
      })),
    );
    const read = await call<{ lists: OpmlListSummary[] }>(
      'GET',
      '/api/lists',
      'opmlwomp.lists.read',
    );
    const reading = read.body.lists.find(({ id }) => id === body.id);
    assert.deepEqual(reading?.sharedWith, [{ name: 'RiverWomp', url: RIVER }]);
    assert.equal((await answerAt('/l/ann/reading.opml', ownToken('riverwomp'))).status, 200);
  });

  it('are shared only with a womp in the settings, by a womp that may share', async () => {
    const id = blogs.split('/').at(-1) ?? '';
    const refused = await shareWith(id, 'https://evil.example');
    assert.deepEqual([refused.status, refused.body.error], [422, 'unknown-womp']);
    const response = await app.request(`/api/lists/${id}/shares`, {
      method: 'POST',
      headers: { authorization: 'Bearer opmlwomp.lists.write for 1' },
      body: JSON.stringify({ url: RIVER }),
    });
    assert.equal(response.status, 403);
  });

  it('are not mistaken for a public list of the same title', async () => {
    const refused = await create({ title: 'Blogs', private: true });
    assert.deepEqual([refused.status, refused.body.error], [409, 'taken']);
    await create({ title: 'Reading', private: true });
    assert.equal((await create({ title: 'Reading', private: true })).status, 200);
  });
});

describe('a version that does not know private lists, on the same database', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'opmlwomp-')), 'opmlwomp.db');

  it('finds no private list, and the list is back after an upgrade', async () => {
    store = new Store(path);
    start();
    const secret = await newList('Secret');
    await post(`${secret}/private`);
    store.close();

    // How versions up to 1.5.2 find a list, by the account in its address, and make one.
    const old = new DatabaseSync(path);
    const found = old.prepare('SELECT * FROM lists WHERE owner = ?').all('1');
    old
      .prepare(
        `INSERT INTO lists (id, owner, slug, title, created_at, updated_at)
         VALUES ('new', '1', 'secret', 'Second', '2026-01-01', '2026-01-01')`,
      )
      .run();
    old.close();
    assert.deepEqual(found, []);

    store = new Store(path);
    start();
    assert.match(await pageOf(secret), /https:\/\/a\.example\/rss/);
    assert.match((await answerAt('/l/ann/secret.opml')).body, /Second/);
    const { status, text } = await post(`${secret}/public`);
    assert.equal(status, 409);
    assert.match(text, /another slug/);
    await post(secret, { title: 'Secret', slug: 'first' });
    await post(`${secret}/public`);
    assert.match((await answerAt('/l/ann/first.opml')).body, /https:\/\/a\.example\/rss/);
    store.close();
  });
});
