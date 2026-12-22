import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, it } from 'node:test';

import type { Url } from '@wompland/domain';
import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { loadConfig } from '../src/config.ts';
import { MAX_FEEDS, MAX_FOLDERS, MAX_INCLUDES } from '../src/db/lists.ts';
import { MIGRATIONS } from '../src/db/schema.ts';
import { Store } from '../src/db/store.ts';
import { DiscoveryError, type Discovery, type FoundFeed } from '../src/discover/discover.ts';
import { createApp, type SignIn } from '../src/http/app.ts';
import { readOpml } from '../src/opml/read-opml.ts';
import { ownerId } from '../src/owner.ts';
import type { Problem } from '../src/problems.ts';

const ORIGIN = 'http://localhost';

/**
 * Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is
 * asking, as `<account id> <username> <confirmed at>`.
 */
const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const [sub, username, confirmedAt] = (c.req.header('x-person') ?? '').split(' ');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: Number(confirmedAt ?? 0), ...(username && { username }) });
    await next();
  },
  requirePersonToken: (scope) => async (c, next) => {
    const [token, sub] = (c.req.header('authorization') ?? '').split(' for ');
    if (token !== `Bearer ${scope}` || sub === undefined) return c.text('No', 401);
    c.set('caller', { sub, clientId: 'riverwomp' });
    return next();
  },
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
};

const feed = (name: string): FoundFeed => ({
  format: 'RSS',
  title: `${name} & co`,
  feedUrl: `https://${name}.example/rss` as Url,
  siteUrl: `https://${name}.example/` as Url,
});

const listAt = (url: string, title = 'V & co'): Discovery => ({
  kind: 'list',
  include: { title, url: url as Url },
});

let store: Store;
/** The feeds behind any address, unless there is a list. */
let found: FoundFeed[];
let foundList: Discovery | undefined;
let announced: string[];
/** What RiverWomp says of the addresses it is asked about, and those addresses. */
let findProblems: (urls: Url[]) => Promise<Problem[]>;
let asked: Url[][];
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  found = [];
  foundList = undefined;
  announced = [];
  asked = [];
  findProblems = () => Promise.resolve([]);
  app = createApp({
    store,
    config: loadConfig({ OPMLWOMP_OPEN: '1' }),
    discover: () => {
      if (foundList !== undefined) return Promise.resolve(foundList);
      return found.length > 0
        ? Promise.resolve({ kind: 'feeds', feeds: found })
        : Promise.reject(new DiscoveryError('No feed there.'));
    },
    findProblems: (urls) => {
      asked.push(urls);
      return findProblems(urls);
    },
    signIn: headerSignIn,
    rssCloud: {
      pleaseNotifyUrl: 'https://cloud.example/pleaseNotify',
      linkHeader: (path) => `<https://cloud.example/websub>; rel="hub", <${path}>; rel="self"`,
      announceChange: (path) => announced.push(path),
    },
  });
});

type Form = Record<string, string | string[] | File>;

/** Requests from one person's browser. */
function browserOf(person: string) {
  const headers = { 'x-person': person };
  const get = async (path: string) => {
    const response = await app.request(path, { headers });
    return { status: response.status, text: await response.text() };
  };
  const post = async (path: string, form: Form = {}, origin = ORIGIN) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(form)) {
      for (const one of [value].flat()) body.append(name, one);
    }
    const response = await app.request(path, {
      method: 'POST',
      headers: { ...headers, origin },
      body,
    });
    const location = response.headers.get('location') ?? '';
    return { status: response.status, location, text: await response.text() };
  };
  /** Makes a list and gives its path. */
  const newList = async (title: string) => (await post('/lists', { title, slug: '' })).location;
  return { get, post, newList };
}

const ann = browserOf('1 ann 100');
const bob = browserOf('2 bob 100');

const published = async (path: string) => readOpml(await (await app.request(path)).text());
const titlesAt = async (path: string) =>
  (await published(path)).subscriptions.map(({ title }) => title);

/** Each folder's title and the titles of its feeds, with those in none under ''. */
const arrangementAt = async (path: string) => {
  const { subscriptions, folders } = await published(path);
  return Object.fromEntries(
    [{ title: '', subscriptions }, ...folders].map((folder) => [
      folder.title,
      folder.subscriptions.map(({ title }) => title),
    ]),
  );
};

/** The path of the edit page behind the button with this label. */
const editPath = (page: string, label: string) =>
  new RegExp(`href="([^"]+/edit)"\\s+aria-label="${label}"`).exec(page)?.[1] ?? '';

/** Makes a folder in one of the person's lists and gives its path. */
async function newFolder(browser: typeof ann, list: string, title: string): Promise<string> {
  await browser.post(`${list}/folders`, { title });
  const { text } = await browser.get(list);
  return editPath(text, `Edit folder: ${title}`).replace(/\/edit$/, '');
}
const idIn = (path: string) => path.split('/').at(-1) ?? '';

describe('lists', () => {
  it('publishes a new list under a slug made from its title', async () => {
    await ann.newList('Écoles & Blogs!');
    const response = await app.request('/l/ann/ecoles-blogs.opml');
    assert.equal(response.headers.get('content-type'), 'text/x-opml; charset=utf-8');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(readOpml(await response.text()), {
      title: 'Écoles & Blogs!',
      subscriptions: [],
      includes: [],
      folders: [],
    });
  });

  it('shows the form again for a missing title, a bad slug and a slug in use', async () => {
    await ann.newList('Blogs');
    const tries: [Form, number, RegExp][] = [
      [{ title: ' ', slug: 'x' }, 400, /Enter a title/],
      [{ title: 'X', slug: '../x' }, 400, /Use lowercase letters/],
      [{ title: '日本', slug: '' }, 400, /Enter a slug/],
      [{ title: 'Blogs', slug: '' }, 409, /already have a list/],
    ];
    for (const [form, status, message] of tries) {
      const response = await ann.post('/lists', form);
      assert.equal(response.status, status);
      assert.match(response.text, message);
    }
  });

  it('lets two people use the same slug', async () => {
    await ann.newList('Blogs');
    assert.match(await bob.newList('Blogs'), /^\/lists\//);
  });

  it('changes the title and the address', async () => {
    const path = await ann.newList('Blogs');
    await ann.post(path, { title: 'Friends', slug: 'friends' });
    assert.equal((await published('/l/ann/friends.opml')).title, 'Friends');
    assert.equal((await app.request('/l/ann/blogs.opml')).status, 404);
  });

  it('deletes a list after asking', async () => {
    const path = await ann.newList('Blogs');
    assert.match((await ann.get(`${path}/delete`)).text, /Delete Blogs\?/);
    await ann.post(`${path}/delete`);
    assert.equal((await ann.get(path)).status, 404);
    assert.equal((await app.request('/l/ann/blogs.opml')).status, 404);
  });

  it('redirects an earlier username and the account id to the current one', async () => {
    await ann.newList('Blogs');
    await browserOf('1 anna 200').get('/');
    for (const name of ['ann', '1']) {
      const response = await app.request(`/l/${name}/blogs.opml`);
      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), '/l/anna/blogs.opml');
    }
  });
});

describe('who may do what', () => {
  it("hides one person's list from another", async () => {
    const path = await ann.newList('Blogs');
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a' });
    const feedPath = editPath((await ann.get(path)).text, 'Edit: a &amp; co');
    const feedId = feedPath.split('/').at(-2);
    const folderId = idIn(await newFolder(ann, path, 'F'));
    foundList = listAt('https://lists.example/v.opml');
    await ann.post(`${path}/find`, { address: 'v' });
    const includePath = editPath((await ann.get(path)).text, 'Edit title: V &amp; co');
    assert.match(includePath, /includes/);
    const includeId = includePath.split('/').at(-2);
    const bobs = await bob.newList('Mine');
    assert.equal((await bob.get(path)).status, 404);
    const onList = ['', '/delete', '/find', '/feeds', '/folders', '/import'];
    const inList = [
      `/feeds/${feedId}/edit`,
      `/feeds/${feedId}/remove`,
      `/includes/${includeId}/edit`,
      `/includes/${includeId}/remove`,
      `/folders/${folderId}/edit`,
      `/folders/${folderId}/delete`,
    ];
    for (const action of [...onList, ...inList]) {
      assert.equal((await bob.post(path + action, { title: 'x' })).status, 404, action);
    }
    for (const action of inList) {
      assert.equal((await bob.post(bobs + action, { title: 'x' })).status, 404, action);
    }
    assert.equal((await bob.get(path + includePath.slice(path.length))).status, 404);
    assert.deepEqual(await arrangementAt('/l/ann/blogs.opml'), { '': ['a & co'] });
    assert.equal((await published('/l/ann/blogs.opml')).includes.length, 1);
  });

  it('refuses a form sent from another site', async () => {
    const response = await ann.post('/lists', { title: 'X', slug: '' }, 'https://evil.example');
    assert.equal(response.status, 403);
  });

  it('shows the homepage to the signed-out and asks them to sign in for the rest', async () => {
    assert.match(await (await app.request('/')).text(), /OpmlWomp manages your OPML/);
    assert.equal((await app.request('/lists/new')).headers.get('location'), '/auth/login');
  });

  it('refuses to start without sign-in unless told to', () => {
    assert.throws(() => loadConfig({}), /OPMLWOMP_OPEN=1/);
  });
});

describe('adding feeds', () => {
  let path: string;
  beforeEach(async () => {
    path = await ann.newList('Blogs');
  });

  it('adds the only feed at once', async () => {
    found = [feed('a')];
    const { location } = await ann.post(`${path}/find`, { address: 'a.example' });
    assert.match((await ann.get(location)).text, /Added 1 feed\./);
    assert.deepEqual((await published('/l/ann/blogs.opml')).subscriptions, [
      { title: 'a & co', feedUrl: 'https://a.example/rss', siteUrl: 'https://a.example/' },
    ]);
  });

  it('says so when the list already has it', async () => {
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a.example' });
    const { location } = await ann.post(`${path}/find`, { address: 'a.example' });
    assert.match((await ann.get(location)).text, /already has it/);
    assert.equal((await titlesAt('/l/ann/blogs.opml')).length, 1);
  });

  it('offers several feeds in a dialog and adds only the chosen ones', async () => {
    found = [feed('a'), feed('b'), feed('c')];
    const { text } = await ann.post(`${path}/find`, { address: 'a.example' });
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), []);
    assert.match(text, /<dialog[^>]* open/);
    const values = checkboxValues(text);
    assert.equal(values.length, 3);
    await ann.post(`${path}/feeds`, { feed: [values[0] ?? '', values[2] ?? ''] });
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), ['a & co', 'c & co']);
  });

  it('marks the feeds the list already has', async () => {
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a.example' });
    found = [feed('a'), feed('b')];
    const { text } = await ann.post(`${path}/find`, { address: 'a.example' });
    assert.equal(text.match(/already in this list/g)?.length, 1);
  });

  it('adds nothing when nothing is chosen, or what is sent is not a feed', async () => {
    for (const feed of [[], ['nonsense'], ['{"title":"x","feedUrl":"javascript:alert(1)"}']]) {
      assert.equal((await ann.post(`${path}/feeds`, { feed })).location, path);
    }
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), []);
  });

  it('keeps what was typed when there is no feed, escaped', async () => {
    const { status, text } = await ann.post(`${path}/find`, { address: '"><script>' });
    assert.equal(status, 400);
    assert.match(text, /No feed there\./);
    assert.match(text, /value="&quot;&gt;&lt;script&gt;"/);
  });

  it('leads back to the list from the address of a form', async () => {
    const response = await app.request(`${path}/find`, { headers: { 'x-person': '1 ann 100' } });
    assert.equal(response.headers.get('location'), path);
  });

  it('renames and removes a feed', async () => {
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a' });
    const edit = editPath((await ann.get(path)).text, 'Edit: a &amp; co');
    await ann.post(edit, { title: ' New\nname ' });
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), ['New name']);
    assert.equal((await ann.post(edit, { title: ' ' })).status, 400);
    await ann.post(edit.replace('/edit', '/remove'));
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), []);
  });
});

describe('folders', () => {
  const OPML = '/l/ann/blogs.opml';
  let path: string;
  beforeEach(async () => {
    path = await ann.newList('Blogs');
  });
  const feedEditPath = async (name: string) =>
    editPath((await ann.get(path)).text, `Edit: ${name} &amp; co`);

  it('moves a feed into a folder and out again', async () => {
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a' });
    const folder = idIn(await newFolder(ann, path, 'F'));
    const edit = await feedEditPath('a');
    await ann.post(edit, { title: 'A', folder });
    assert.match((await ann.get(edit)).text, new RegExp(`value="${folder}" selected`));
    assert.deepEqual(await arrangementAt(OPML), { '': [], F: ['A'] });
    await ann.post(edit, { title: 'A', folder: '' });
    assert.deepEqual(await arrangementAt(OPML), { '': ['A'] });
  });

  it('refuses a blank title and one the list has', async () => {
    const folder = await newFolder(ann, path, 'F');
    await newFolder(ann, path, 'G');
    for (const [title, status, message] of [
      [' ', 400, /Enter a title/],
      ['G', 409, /already has a folder called “G”/],
    ] as const) {
      for (const action of [`${path}/folders`, `${folder}/edit`]) {
        const response = await ann.post(action, { title });
        assert.equal(response.status, status);
        assert.match(response.text, message);
      }
    }
    assert.equal((await ann.post(`${folder}/edit`, { title: 'F' })).status, 303);
  });

  it('renames a folder, and deletes it after asking but keeps its feeds', async () => {
    const folder = await newFolder(ann, path, 'F');
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a', folder: idIn(folder) });
    await ann.post(`${folder}/edit`, { title: ' New  name ' });
    assert.deepEqual(await arrangementAt(OPML), { '': [], 'New name': ['a & co'] });
    assert.match((await ann.get(`${folder}/delete`)).text, /Delete New name\?/);
    await ann.post(`${folder}/delete`);
    assert.deepEqual(await arrangementAt(OPML), { '': ['a & co'] });
  });

  it('offers a folder for a new feed only when there is one', async () => {
    assert.doesNotMatch((await ann.get(path)).text, /<select/);
    await newFolder(ann, path, 'F');
    assert.match((await ann.get(path)).text, /<select/);
  });

  it('remembers the chosen folder through the dialog and an error', async () => {
    const folder = idIn(await newFolder(ann, path, 'F'));
    const failed = await ann.post(`${path}/find`, { address: 'x', folder });
    assert.match(failed.text, new RegExp(`value="${folder}" selected`));
    found = [feed('a'), feed('b')];
    const { text } = await ann.post(`${path}/find`, { address: 'a', folder });
    const kept = /type="hidden" name="folder" value="([^"]*)"/.exec(text)?.[1] ?? '';
    await ann.post(`${path}/feeds`, { feed: checkboxValues(text), folder: kept });
    assert.deepEqual(await arrangementAt(OPML), { '': [], F: ['a & co', 'b & co'] });
  });

  it("refuses the id of another list's or person's folder", async () => {
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a' });
    const edit = await feedEditPath('a');
    const value = JSON.stringify(feed('b'));
    found = [feed('b')];
    for (const browser of [ann, bob]) {
      const folder = idIn(await newFolder(browser, await browser.newList('Other'), 'F'));
      assert.notEqual(folder, '');
      assert.equal((await ann.post(edit, { title: 'x', folder })).status, 404);
      assert.equal((await ann.post(`${path}/find`, { address: 'b', folder })).status, 404);
      assert.equal((await ann.post(`${path}/feeds`, { feed: value, folder })).status, 404);
    }
    assert.deepEqual(await arrangementAt(OPML), { '': ['a & co'] });
  });

  it('announces each change to a folder, and no refused one', async () => {
    const folder = await newFolder(ann, path, 'F');
    await ann.post(`${path}/folders`, { title: 'F' });
    assert.equal(announced.length, 1);
    await ann.post(`${folder}/edit`, { title: 'G' });
    await ann.post(`${folder}/delete`);
    assert.deepEqual(announced, Array(3).fill(OPML));
  });
});

describe('included lists', () => {
  const OPML = '/l/ann/blogs.opml';
  const V = 'https://lists.example/v.opml';
  let path: string;
  beforeEach(async () => {
    path = await ann.newList('Blogs');
    foundList = listAt(V);
  });
  const add = (more: Form = {}) => ann.post(`${path}/find`, { address: 'typed.example', ...more });

  it('includes an OPML list beside the folders, whatever folder was chosen, and says so', async () => {
    const folder = idIn(await newFolder(ann, path, 'F'));
    const { text } = await ann.get((await add({ folder })).location);
    assert.match(text, /Included 1 list, beside the folders and not in one\./);
    assert.match(text, /none are copied here/);
    assert.match(text, new RegExp(`href="${V}"`));
    const { subscriptions, includes } = await published(OPML);
    assert.deepEqual(includes, [{ title: 'V & co', url: V }]);
    assert.deepEqual(subscriptions, []);
    assert.equal(announced.length, 2);
  });

  it('says so, and announces nothing, when the list already includes it', async () => {
    await add();
    assert.match((await ann.get((await add()).location)).text, /already has it/);
    assert.equal((await published(OPML)).includes.length, 1);
    assert.equal(announced.length, 1);
  });

  it('refuses its own address under any name, but not that of another list', async () => {
    await ann.newList('Other');
    await browserOf('1 anna 200').get('/');
    for (const own of ['anna', 'ann', '1']) {
      foundList = listAt(`${ORIGIN}/l/${own}/blogs.opml`);
      const { status, text } = await add();
      assert.equal(status, 400, own);
      assert.match(text, /A list cannot include itself\./);
      assert.match(text, /value="typed\.example"/);
    }
    for (const other of [`${ORIGIN}/l/anna/other.opml`, 'https://x.example/l/anna/blogs.opml']) {
      foundList = listAt(other);
      assert.equal((await add()).status, 303, other);
    }
    assert.equal(announced.length, 2);
  });

  it('renames and removes one, and announces each', async () => {
    await add();
    const edit = editPath((await ann.get(path)).text, 'Edit title: V &amp; co');
    assert.match((await ann.get(edit)).text, /value="V &amp; co"/);
    assert.equal((await ann.post(edit, { title: ' ' })).status, 400);
    await ann.post(edit, { title: ' New\nname ' });
    assert.deepEqual((await published(OPML)).includes, [{ title: 'New name', url: V }]);
    await ann.post(edit.replace('/edit', '/remove'));
    assert.deepEqual((await published(OPML)).includes, []);
    assert.deepEqual(announced, Array(3).fill(OPML));
  });

  it('refuses one too many, and keeps what was typed', async () => {
    for (let i = 0; i < MAX_INCLUDES; i++) {
      foundList = listAt(`https://lists.example/${i}`);
      await add();
    }
    foundList = listAt(V);
    const { status, text } = await add();
    assert.equal(status, 409);
    assert.match(text, /at most 50 included lists/);
    assert.match(text, /value="typed\.example"/);
    assert.equal((await published(OPML)).includes.length, MAX_INCLUDES);
  });

  it('are counted on “Your lists” only when there are any', async () => {
    assert.doesNotMatch((await ann.get('/')).text, /included list/);
    await add();
    assert.match((await ann.get('/')).text, /0 feeds and 1 included list</);
  });
});

describe('broken feeds', () => {
  const url = (name: string) => feed(name).feedUrl;
  const VENDOR = 'https://v.example/v.opml' as Url;
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000 - 1000);
  const failing = (name: string, error = 'HTTP 404'): Problem => ({
    url: url(name),
    readAs: 'feed',
    kind: 'failing',
    error,
    failures: 9,
    since: daysAgo(6),
  });
  const moved = (from: string, to: string): Problem => ({
    url: url(from),
    readAs: 'feed',
    kind: 'moved',
    movedTo: to as Url,
  });
  const report = (...problems: Problem[]) => {
    findProblems = () => Promise.resolve(problems);
  };

  let path: string;
  beforeEach(async () => {
    path = await ann.newList('Blogs');
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a.example' });
    const tech = idIn(await newFolder(ann, path, 'Tech'));
    found = [feed('b')];
    await ann.post(`${path}/find`, { address: 'b.example', folder: tech });
    foundList = listAt(VENDOR);
    await ann.post(`${path}/find`, { address: VENDOR });
    asked = [];
    announced = [];
  });

  /** The row of the list page that the note's link to this title leads to. */
  const rowOf = (page: string, title: string) => {
    const id = new RegExp(`href="#([^"]+)">${title}<`).exec(page)?.[1];
    return page.split('<li').find((row) => row.includes(`id="${id}"`)) ?? '';
  };

  it('are looked for among the feeds in and out of folders, and the included lists', async () => {
    await ann.get(path);
    assert.deepEqual(asked, [[url('a'), url('b'), VENDOR]]);
  });

  it('are counted near the top, each with a link to its row and the reason there', async () => {
    report(failing('b'), {
      url: VENDOR,
      readAs: 'list',
      kind: 'gone',
      since: null,
    });
    const { text } = await ann.get(path);
    assert.match(text, /1 feed and 1 included list\s+need attention/);
    assert.match(rowOf(text, 'b &amp; co'), /Page not found, failing for 6 days/);
    assert.match(rowOf(text, 'V &amp; co'), /Removed for good by its site/);
    assert.equal(rowOf(text, 'a &amp; co'), '');
    assert.doesNotMatch(text, /Update address/);
  });

  it('leave the page as it was when there are none, or RiverWomp cannot say', async (t) => {
    const { text } = await ann.get(path);
    assert.doesNotMatch(text, /attention|undefined/);
    const logged = t.mock.method(console, 'error', () => {});
    findProblems = () => Promise.reject(new Error('RiverWomp is down'));
    assert.deepEqual(await ann.get(path), { status: 200, text });
    assert.match(String(logged.mock.calls[0]?.arguments[0]), /RiverWomp is down/);
  });

  it('do not mark an included list for what is wrong with the same address as a feed', async () => {
    report({ ...failing('a'), url: VENDOR });
    assert.doesNotMatch((await ann.get(path)).text, /attention/);
  });

  it('show what RiverWomp said escaped, when there are no plainer words', async () => {
    report(failing('a', '<script>alert(1)</script>'));
    const { text } = await ann.get(path);
    assert.match(text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;, failing for 6 days/);
  });

  it('are neither shown nor looked for in the published list', async () => {
    const before = await (await app.request('/l/ann/blogs.opml')).text();
    report(failing('a'), moved('b', 'https://new.example/rss'));
    assert.equal(await (await app.request('/l/ann/blogs.opml')).text(), before);
    assert.deepEqual(asked, []);
  });

  describe('that moved', () => {
    const NEW = 'https://new.example/rss?a=1&b=2';
    /** Presses the button in the feed's row, as a browser does with the form it is in. */
    const updateAddress = async (title: string) => {
      const row = rowOf((await ann.get(path)).text, title);
      const action = /action="([^"]+\/address)"/.exec(row)?.[1] ?? '';
      const value = /name="address" value="([^"]+)"/.exec(row)?.[1] ?? '';
      return ann.post(action, { address: value.replaceAll('&amp;', '&') });
    };

    it('get their new address with a button, and keep their title and folder', async () => {
      report(moved('b', NEW));
      assert.equal((await updateAddress('b &amp; co')).location, path);
      const { folders } = await published('/l/ann/blogs.opml');
      assert.deepEqual(folders, [
        {
          title: 'Tech',
          subscriptions: [{ title: 'b & co', feedUrl: NEW, siteUrl: feed('b').siteUrl }],
        },
      ]);
      assert.deepEqual(announced, ['/l/ann/blogs.opml']);
    });

    it('have no button when the list already has the new address', async () => {
      report(moved('b', url('a')));
      const row = rowOf((await ann.get(path)).text, 'b &amp; co');
      assert.match(row, /which this list already has/);
      assert.doesNotMatch(row, /Update address/);
    });

    it('become one with the feed at the new address, if it was added meanwhile', async () => {
      report(moved('b', url('c')));
      const { text } = await ann.get(path);
      const action = /action="([^"]+\/address)"/.exec(text)?.[1] ?? '';
      foundList = undefined;
      found = [feed('c')];
      await ann.post(`${path}/find`, { address: 'c.example' });
      await ann.post(action, { address: url('c') });
      assert.deepEqual(await arrangementAt('/l/ann/blogs.opml'), {
        '': ['a & co'],
        Tech: ['c & co'],
      });
    });

    it('take only a web address, from the person whose list it is, on this site', async () => {
      report(moved('b', NEW));
      const { text } = await ann.get(path);
      const action = /action="([^"]+\/address)"/.exec(text)?.[1] ?? '';
      const before = await published('/l/ann/blogs.opml');
      for (const address of ['', 'javascript:alert(1)', 'ftp://new.example/', 'new.example']) {
        assert.equal((await ann.post(action, { address })).status, 400);
      }
      assert.equal((await bob.post(action, { address: NEW })).status, 404);
      assert.equal((await ann.post(action, { address: NEW }, 'https://evil.example')).status, 403);
      assert.deepEqual(await published('/l/ann/blogs.opml'), before);
      assert.deepEqual(announced, []);
    });
  });
});

describe('telling readers of changes through rssCloud', () => {
  let path: string;
  beforeEach(async () => {
    path = await ann.newList('Blogs');
    found = [feed('a')];
    await ann.post(`${path}/find`, { address: 'a' });
  });

  it('names the cloud server in each list', async () => {
    const opml = await (await app.request('/l/ann/blogs.opml')).text();
    assert.match(opml, /<source:cloud>https:\/\/cloud\.example\/pleaseNotify<\/source:cloud>/);
  });

  it('names the WebSub hub with each list, also when the reader already has it', async () => {
    const first = await app.request('/l/ann/blogs.opml');
    const etag = first.headers.get('etag') ?? '';
    const again = await app.request('/l/ann/blogs.opml', { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
    for (const { headers } of [first, again]) {
      assert.equal(
        headers.get('link'),
        '<https://cloud.example/websub>; rel="hub", </l/ann/blogs.opml>; rel="self"',
      );
    }
  });

  it('announces each change to the feeds in a list', async () => {
    const edit = editPath((await ann.get(path)).text, 'Edit: a &amp; co');
    await ann.post(edit, { title: 'New name' });
    await ann.post(edit.replace('/edit', '/remove'));
    assert.deepEqual(announced, Array(3).fill('/l/ann/blogs.opml'));
  });

  it('announces an edited list at its new address', async () => {
    await ann.post(path, { title: 'Friends', slug: 'friends' });
    assert.equal(announced.at(-1), '/l/ann/friends.opml');
  });

  it('announces nothing when the list already has the feed', async () => {
    await ann.post(`${path}/find`, { address: 'a' });
    assert.equal(announced.length, 1);
  });
});

describe('sharing lists with other womps', () => {
  const ask = (authorization?: string) =>
    app.request('/shared/opml-lists', { headers: authorization ? { authorization } : {} });

  it('gives the lists of the person the token stands for, and no one else’s', async () => {
    await ann.newList('Blogs');
    await bob.newList('Secrets');
    const response = await ask('Bearer opmlwomp.titles.read for 1');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      lists: [{ title: 'Blogs', slug: 'blogs', url: `${ORIGIN}/l/ann/blogs.opml` }],
    });
  });

  it('refuses without a good token', async () => {
    assert.equal((await ask()).status, 401);
    assert.equal((await ask('Bearer opmlwomp.lists.read for 1')).status, 401);
  });
});

describe('importing OPML', () => {
  const opml = (count: number) =>
    new File(
      [
        `<opml><body>${Array.from({ length: count }, (_, i) => `<outline text="F" xmlUrl="https://f.example/${i}"/>`).join('')}</body></opml>`,
      ],
      'list.opml',
    );

  it('adds the feeds the list lacks', async () => {
    const path = await ann.newList('Blogs');
    assert.match((await ann.post(`${path}/import`, { file: opml(2) })).location, /added=2$/);
    assert.match((await ann.post(`${path}/import`, { file: opml(5) })).location, /added=3$/);
  });

  const OPML = '/l/ann/blogs.opml';
  const outline = (name: string, more = '') =>
    `<outline text="${name}" xmlUrl="https://${name}.example/rss" ${more}/>`;
  const file = (body: string) =>
    new File(
      [`<opml xmlns:frss="https://freshrss.org/opml"><body>${body}</body></opml>`],
      'freshrss.opml',
    );
  const foldered = () =>
    file(`<outline text="F">${outline('a', 'description="About a"')}${outline('b')}</outline>
      <outline text="V" frss:opmlUrl="https://lists.example/v.opml">${outline('c')}</outline>`);

  it('publishes the folders, descriptions and included lists of the file', async () => {
    const path = await ann.newList('Blogs');
    const { location } = await ann.post(`${path}/import`, { file: foldered() });
    assert.deepEqual(await published(OPML), {
      ...readOpml(await foldered().text()),
      title: 'Blogs',
    });
    const { text } = await ann.get(location);
    assert.match(text, /Added 2 feeds\. Included 1 list, beside the folders/);
    assert.match(text, /href="https:\/\/lists\.example\/v\.opml"/);
  });

  it('gives folders to feeds imported when lists had none, and says so', async () => {
    const path = await ann.newList('Blogs');
    await ann.post(`${path}/import`, { file: file(outline('a') + outline('b') + outline('c')) });
    const { location } = await ann.post(`${path}/import`, { file: foldered() });
    const { text } = await ann.get(location);
    assert.match(text, /Moved 2 feeds already in the list into folders\./);
    assert.doesNotMatch(text, /Nothing to add/);
    const { subscriptions, folders } = await published(OPML);
    assert.deepEqual(folders, readOpml(await foldered().text()).folders);
    assert.deepEqual(
      subscriptions.map(({ title }) => title),
      ['c'],
    );
    assert.equal(announced.length, 2);
  });

  it('changes and announces nothing when the same file comes again', async () => {
    const path = await ann.newList('Blogs');
    await ann.post(`${path}/import`, { file: foldered() });
    const before = await (await app.request(OPML)).text();
    const { location } = await ann.post(`${path}/import`, { file: foldered() });
    assert.match((await ann.get(location)).text, /Nothing to add/);
    assert.equal(await (await app.request(OPML)).text(), before);
    assert.equal(announced.length, 1);
  });

  it('keeps the title and the folder a person gave a feed', async () => {
    const path = await ann.newList('Blogs');
    await ann.post(`${path}/import`, { file: file(outline('a') + outline('b')) });
    const folder = idIn(await newFolder(ann, path, 'Mine'));
    const { text } = await ann.get(path);
    await ann.post(editPath(text, 'Edit: a'), { title: 'My a', folder });
    await ann.post(`${path}/import`, {
      file: file(
        `<outline text="F">${outline('a')}</outline><outline text="G">${outline('b')}</outline>`,
      ),
    });
    assert.deepEqual(await arrangementAt(OPML), { '': [], G: ['b'], Mine: ['My a'] });
    // The published list would name an empty folder, which readOpml leaves out.
    assert.doesNotMatch((await ann.get(path)).text, /Edit folder: F/);
  });

  it('fills in a description that is missing, and says so', async () => {
    const path = await ann.newList('Blogs');
    const body = (more: string) => file(`<outline text="F">${outline('a', more)}</outline>`);
    await ann.post(`${path}/import`, { file: body('') });
    const { location } = await ann.post(`${path}/import`, { file: body('description="D"') });
    assert.match((await ann.get(location)).text, /gained descriptions/);
    await ann.post(`${path}/import`, { file: body('description="Other"') });
    const [folder] = (await published(OPML)).folders;
    assert.equal(folder?.subscriptions[0]?.description, 'D');
    assert.equal(announced.length, 2);
  });

  const include = (title: string, url: string) =>
    `<outline type="include" text="${title}" url="${url}"/>`;

  it('includes the lists it lacks, keeps those it has, and leaves itself out', async () => {
    const path = await ann.newList('Blogs');
    await ann.post(`${path}/import`, { file: file(include('Mine', 'https://x.example/a')) });
    const { location } = await ann.post(`${path}/import`, {
      file: file(
        include('Theirs', 'https://x.example/a') +
          include('B', 'https://x.example/b') +
          include('C', 'https://x.example/c') +
          include('Itself', `${ORIGIN}${OPML}`),
      ),
    });
    assert.match((await ann.get(location)).text, /Included 2 lists/);
    assert.deepEqual(
      (await published(OPML)).includes.map(({ title }) => title),
      ['B', 'C', 'Mine'],
    );
  });

  it('adds none of a file that includes too many lists', async () => {
    const path = await ann.newList('Blogs');
    const lists = Array.from({ length: MAX_INCLUDES + 1 }, (_, i) =>
      include(`${i}`, `https://x.example/${i}`),
    );
    const { status, text } = await ann.post(`${path}/import`, {
      file: file(outline('a') + lists.join('')),
    });
    assert.equal(status, 409);
    assert.match(text, /at most 50 included lists/);
    const { subscriptions, includes } = await published(OPML);
    assert.deepEqual([subscriptions, includes], [[], []]);
  });

  it('adds none of a file with too many folders', async () => {
    const path = await ann.newList('Blogs');
    const folders = Array.from(
      { length: MAX_FOLDERS + 1 },
      (_, i) => `<outline text="F${i}">${outline(`f${i}`)}</outline>`,
    );
    const { status, text } = await ann.post(`${path}/import`, { file: file(folders.join('')) });
    assert.equal(status, 409);
    assert.match(text, /at most 500 folders/);
    assert.deepEqual(await arrangementAt(OPML), { '': [] });
  });

  it('refuses a file that is not OPML, or none', async () => {
    const path = await ann.newList('Blogs');
    for (const file of [new File(['hello'], 'x.txt'), '']) {
      const { status, text } = await ann.post(`${path}/import`, { file });
      assert.equal(status, 400);
      assert.match(text, /Choose an OPML file\./);
    }
  });

  it('adds none of a file that would overfill the list', async () => {
    const path = await ann.newList('Blogs');
    const { status, text } = await ann.post(`${path}/import`, { file: opml(MAX_FEEDS + 1) });
    assert.equal(status, 409);
    assert.match(text, /at most 5,000 feeds/);
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), []);
  });
});

describe('upgrading a database', () => {
  it('keeps the lists and feeds made before there were folders', (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'opmlwomp-'));
    t.after(() => rmSync(folder, { recursive: true }));
    const file = join(folder, 'v1.db');
    const v1 = new DatabaseSync(file);
    v1.exec(`${MIGRATIONS[0]}
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, '2026-01-01T00:00:00.000Z');
      INSERT INTO lists VALUES ('l', '1', 'blogs', 'Blogs', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO subscriptions VALUES ('f', 'l', 'https://a.example/rss', 'A', NULL);`);
    v1.close();
    for (const opening of ['first', 'second']) {
      const upgraded = new Store(file);
      const [list] = upgraded.lists.listFor(ownerId('1'));
      assert.ok(list, opening);
      assert.deepEqual(upgraded.lists.contentsOf(list), {
        title: 'Blogs',
        subscriptions: [{ id: 'f', title: 'A', feedUrl: 'https://a.example/rss' }],
        includes: [],
        folders: [],
      });
      upgraded.close();
    }
  });
});

function checkboxValues(page: string): string[] {
  return [...page.matchAll(/name="feed"\s+value="([^"]*)"/g)].map(([, value = '']) =>
    value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
  );
}
