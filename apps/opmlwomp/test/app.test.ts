import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import type { Url } from '@wompland/domain';
import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { loadConfig } from '../src/config.ts';
import { MAX_FEEDS } from '../src/db/lists.ts';
import { Store } from '../src/db/store.ts';
import { DiscoveryError, type FoundFeed } from '../src/discover/discover.ts';
import { createApp, type SignIn } from '../src/http/app.ts';
import { readOpml } from '../src/opml/read-opml.ts';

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
  bearerSubject: (c) =>
    Promise.resolve(/^Bearer token-of-(.+)$/.exec(c.req.header('authorization') ?? '')?.[1]),
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
};

const feed = (name: string): FoundFeed => ({
  format: 'RSS',
  title: `${name} & co`,
  feedUrl: `https://${name}.example/rss` as Url,
  siteUrl: `https://${name}.example/` as Url,
});

let store: Store;
let found: FoundFeed[];
let announced: string[];
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  found = [];
  announced = [];
  app = createApp({
    store,
    config: loadConfig({ OPMLWOMP_OPEN: '1' }),
    findFeeds: () =>
      found.length > 0
        ? Promise.resolve(found)
        : Promise.reject(new DiscoveryError('No feed there.')),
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

describe('lists', () => {
  it('publishes a new list under a slug made from its title', async () => {
    await ann.newList('Écoles & Blogs!');
    const response = await app.request('/l/ann/ecoles-blogs.opml');
    assert.equal(response.headers.get('content-type'), 'text/x-opml; charset=utf-8');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(readOpml(await response.text()), {
      title: 'Écoles & Blogs!',
      subscriptions: [],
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
    const feedPath = /href="([^"]+)\/rename"/.exec((await ann.get(path)).text)?.[1] ?? '';
    const feedId = feedPath.split('/').at(-1);
    const bobs = await bob.newList('Mine');
    assert.equal((await bob.get(path)).status, 404);
    for (const action of ['', '/delete', '/find', '/feeds', '/import', `/feeds/${feedId}/remove`]) {
      assert.equal((await bob.post(path + action, { title: 'x' })).status, 404, action);
    }
    assert.equal((await bob.post(`${bobs}/feeds/${feedId}/remove`)).status, 404);
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), ['a & co']);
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
    const rename = /href="([^"]+\/rename)"/.exec((await ann.get(path)).text)?.[1] ?? '';
    await ann.post(rename, { title: ' New\nname ' });
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), ['New name']);
    assert.equal((await ann.post(rename, { title: ' ' })).status, 400);
    await ann.post(rename.replace('rename', 'remove'));
    assert.deepEqual(await titlesAt('/l/ann/blogs.opml'), []);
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
    const rename = /href="([^"]+\/rename)"/.exec((await ann.get(path)).text)?.[1] ?? '';
    await ann.post(rename, { title: 'New name' });
    await ann.post(rename.replace('rename', 'remove'));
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
    const response = await ask('Bearer token-of-1');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      lists: [{ title: 'Blogs', slug: 'blogs', url: `${ORIGIN}/l/ann/blogs.opml` }],
    });
  });

  it('refuses without a good token', async () => {
    assert.equal((await ask()).status, 401);
    assert.equal((await ask('Bearer nonsense')).status, 401);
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

function checkboxValues(page: string): string[] {
  return [...page.matchAll(/name="feed"\s+value="([^"]*)"/g)].map(([, value = '']) =>
    value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
  );
}
