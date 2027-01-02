import { headerSignIn } from '@wompland/oidc-client/testing';
import type { RiverSummary } from '@wompland/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import type { createApp } from '../src/http/app.ts';
import { LIST_NO_LONGER_SHARED, LIST_NOT_FOUND } from '../src/list-reading.ts';
import type { OwnerId } from '../src/owner.ts';
import { Clock } from '../src/poll/clock.ts';
import { Poller } from '../src/poll/poller.ts';
import { openConfig } from './support/config.ts';
import { q, setup } from './support/http-app.ts';
import { OpmlWompServer, Site, TokenIssuer, type HostedList } from './support/opmlwomp-server.ts';
import { ada, bob, draft } from './support/private-river.ts';
import { browserOf } from './support/sign-in.ts';

const PATH = '/l/ada/blogs.opml';
const MINUTE = 60_000;

let opmlWomp: OpmlWompServer;
let elsewhere: Site;
let authWomp: TokenIssuer;
let store: Store;
let poller: Poller;
let now: number;
let subscribed: Map<string, object>;
let dropped: string[];
let app: ReturnType<typeof createApp>['app'];
let list: string;

const outline = (name: string) =>
  `<outline text="${name}" xmlUrl="${elsewhere.origin}/${name}.xml"/>`;
const CANARY_FEED =
  '<rss version="2.0"><channel><title>Canary feed</title><item><guid>1</guid><title>Canary post</title></item></channel></rss>';
const include = (address: string) => `<outline text="inc" type="include" url="${address}"/>`;
const opml = (title: string, ...outlines: string[]) =>
  `<opml version="2.0"><head><title>${title}</title></head><body>${outlines.join('')}</body></opml>`;

/** Changes Ada's list at OpmlWomp, or makes it. */
const host = (changes: Partial<HostedList> = {}, path = PATH) =>
  opmlWomp.lists.set(path, {
    owner: ada,
    isPrivate: true,
    isShared: true,
    body: opml('Canary list', outline('canary')),
    ...opmlWomp.lists.get(path),
    ...changes,
  });

beforeEach(async () => {
  opmlWomp = await new OpmlWompServer().start();
  elsewhere = await new Site().start();
  elsewhere.pages.set('/canary.xml', { status: 200, body: CANARY_FEED });
  authWomp = new TokenIssuer();
  list = opmlWomp.origin + PATH;
  now = Date.now();
  subscribed = new Map();
  dropped = [];
  store = openStore(':memory:');
  store.usernames.recordUsername(ada, 'ada', 100);
  store.usernames.recordUsername(bob, 'bob', 100);
  const config = openConfig({ OPMLWOMP_URL: opmlWomp.origin, ALLOW_PRIVATE_NETWORKS: 'true' });
  const push = {
    routes: undefined as never,
    syncList: (address: string, head: object) => {
      subscribed.set(address, head);
      return Promise.resolve();
    },
    syncFeed: () => Promise.resolve(),
    drop: (address: string) => {
      dropped.push(address);
      return Promise.resolve();
    },
    renewDue: () => Promise.resolve(),
  };
  poller = new Poller({
    store,
    config,
    push,
    askOpmlWomp: authWomp.caller(opmlWomp.origin),
    clock: new Clock(() => new Date(now)),
    log: () => {},
    onFeedUpdated: () => {},
  });
  ({ app } = setup({
    store,
    config,
    signIn: headerSignIn,
    syncLists: () => poller.syncLists(),
    readList: (address) => poller.readList(address),
    readNewFeed: (river, feedUrl) => poller.readNewFeed(river, feedUrl),
    listChanged: (address) => poller.listChanged(address),
  }));
  host();
});

afterEach(async () => {
  await poller.stop();
  opmlWomp.stop();
  elsewhere.stop();
  store.close();
});

const browser = (person: OwnerId) =>
  browserOf(app, person === ada ? 'id-ada ada 100' : 'id-bob bob 100');

/** Gives the person a river, and waits until its list and the feed on it are read. */
async function follow(person: OwnerId, slug: string, { isPrivate = true, address = list } = {}) {
  store.rivers.create(person, draft(slug, address, isPrivate));
  poller.syncLists();
  await poller.readList(address);
  await poller.checkFeed(`${elsewhere.origin}/canary.xml`);
}
const poll = (address = list) => poller.refreshList(address);

async function make(person: OwnerId, listUrl = list) {
  const res = await app.request('/api/rivers', {
    method: 'POST',
    headers: { authorization: `Bearer riverwomp.rivers.write for ${person} from reader` },
    body: JSON.stringify({ listUrl }),
  });
  return { status: res.status, river: (await res.json()) as RiverSummary };
}

/** Every way to the contents of a river at `/r/<name>/<slug>/` and of its list. */
const waysTo = (name: string, slug: string, address = list) => [
  `/r/${name}/${slug}/`,
  `/r/${name}/${slug}/blogroll`,
  `/r/${name}/${slug}/river.json`,
  `/r/${name}/${slug}/blogroll.json`,
  `/api/river?url=${q(address)}`,
  `/getriver?url=${q(address)}`,
  `/getriverfromopml?url=${q(address)}`,
  `/getfeedlistfromopml?url=${q(address)}`,
  `/getfeed?url=${q(`${elsewhere.origin}/canary.xml`)}`,
  `/getfeeditems?url=${q(`${elsewhere.origin}/canary.xml`)}`,
  '/',
];
/** The ways that show someone anything of Ada's list. Nobody else may have one. */
async function leaksTo(person: OwnerId | undefined, ways: string[]): Promise<string[]> {
  const leaks: string[] = [];
  for (const way of ways) {
    const res = await (person ? browser(person).get(way) : app.request(way));
    if (/canary/i.test(await res.text())) leaks.push(way);
  }
  return leaks;
}
const nameOf = (person: OwnerId) => (person === ada ? 'ada' : 'bob');
const page = async (person: OwnerId, path: string) =>
  (await (await browser(person).get(path)).text()).replace(/\s+/g, ' ');

describe('a private list that is shared with RiverWomp', () => {
  it('is shown to its owner, on every page and call', async () => {
    await follow(ada, 'mine');
    const ways = waysTo('ada', 'mine').filter((way) => !way.endsWith('/blogroll'));
    expect(await leaksTo(ada, ways)).toEqual(ways);
    const res = await browser(ada).get(`/api/river?url=${q(list)}`);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('is not registered for push, which would name it and its owner to a hub', async () => {
    await follow(ada, 'mine');
    expect([...subscribed]).toEqual([[list, {}]]);
  });

  it('lets go of the push of a feed that leaves as the list is made public', async () => {
    await follow(ada, 'mine');
    host({ isPrivate: false, body: opml('Canary list') });
    await poll();
    expect(dropped).toEqual([`${elsewhere.origin}/canary.xml`]);
  });

  it('is asked for with the token first once it is known, and not sent again unchanged', async () => {
    await follow(ada, 'mine');
    expect(opmlWomp.requestsFor(PATH)).toEqual(['plain', 'token']);
    await poll();
    expect(opmlWomp.requestsFor(PATH)).toEqual(['plain', 'token', 'token']);
    expect(opmlWomp.asked.at(-1)?.headers['if-none-match']).toBeDefined();
    expect(store.visibility.visibleList(list, ada)).not.toEqual({ key: list, address: list });
    expect(await leaksTo(ada, [`/api/river?url=${q(list)}`])).toHaveLength(1);
  });

  it('is like none for someone who types its address, before and after its owner follows it', async () => {
    const none = `${opmlWomp.origin}/l/ada/none.opml`;
    await follow(bob, 'none', { address: none });
    await follow(bob, 'typed');
    await follow(ada, 'mine');
    await poll();
    await follow(bob, 'again', { isPrivate: false });
    for (const slug of ['typed', 'again']) {
      expect(await leaksTo(bob, waysTo('bob', slug))).toEqual([]);
      expect(await leaksTo(undefined, waysTo('bob', slug))).toEqual([]);
    }
    const [forNone, forHers] = [await make(bob, none), await make(bob)];
    expect(forHers.river.list).toEqual({ state: 'not-found', message: LIST_NOT_FOUND });
    expect(forHers.river.list).toEqual(forNone.river.list);
    expect(await leaksTo(ada, [`/api/river?url=${q(list)}`])).toHaveLength(1);
  });

  it('is not named by the calls that take an address, also for a stored copy’s own key', async () => {
    await follow(ada, 'mine');
    const key = store.visibility.visibleList(list, ada)!.key;
    expect(await leaksTo(bob, waysTo('ada', 'mine', key))).toEqual([]);
    expect(await leaksTo(undefined, waysTo('ada', 'mine', key))).toEqual([]);
  });
});

describe('a public list that is made private', () => {
  beforeEach(async () => {
    host({ isPrivate: false });
    await follow(ada, 'hers', { isPrivate: false });
    await follow(bob, 'his', { isPrivate: false });
    expect(await leaksTo(undefined, waysTo('bob', 'his'))).not.toEqual([]);
  });

  it('was read without a token', () => {
    expect(new Set(opmlWomp.requestsFor(PATH))).toEqual(new Set(['plain']));
    expect(authWomp.asked).toBe(0);
  });

  it('is gone for everyone but its owner, whose river becomes private', async () => {
    host({ isPrivate: true });
    await poll();
    for (const [name, slug] of [
      ['bob', 'his'],
      ['ada', 'hers'],
    ] as const) {
      expect(await leaksTo(undefined, waysTo(name, slug))).toEqual([]);
      expect(await leaksTo(bob, waysTo(name, slug))).toEqual([]);
    }
    expect(await leaksTo(ada, ['/r/ada/hers/river.json'])).toHaveLength(1);
    expect(store.rivers.findBySlug(ada, 'hers')?.isPrivate).toBe(true);
    expect(store.rivers.findBySlug(bob, 'his')?.isPrivate).toBe(false);
    expect(await page(ada, '/')).toContain('Its list is private in OpmlWomp, so only you can see');
    expect(subscribed.get(list)).toEqual({});
  });

  it('is gone for everyone when it is not shared', async () => {
    host({ isPrivate: true, isShared: false });
    await poll();
    for (const person of [ada, bob, undefined])
      expect(await leaksTo(person, waysTo('bob', 'his'))).toEqual([]);
    expect(await page(ada, '/')).toContain('OpmlWomp has no list at this address');
  });

  it('is gone from the lists that include it, and from addresses that lead to it', async () => {
    const [including, leading] = [`${elsewhere.origin}/in.opml`, `${elsewhere.origin}/to.opml`];
    elsewhere.pages.set('/in.opml', { status: 200, body: opml('X', include(list), outline('x')) });
    elsewhere.pages.set('/to.opml', { status: 302, location: list });
    await follow(bob, 'including', { isPrivate: false, address: including });
    await follow(bob, 'leading', { isPrivate: false, address: leading });
    for (const address of [including, leading])
      expect(await leaksTo(undefined, [`/getfeedlistfromopml?url=${q(address)}`])).toHaveLength(1);
    host({ isPrivate: true });
    for (const address of [list, including, leading]) await poll(address);
    for (const address of [including, leading])
      expect(await leaksTo(undefined, waysTo('bob', 'including', address))).toEqual([]);
    expect(store.lists.feedUrls(including)).toEqual([`${elsewhere.origin}/x.xml`]);
    opmlWomp.isDown = true;
    await poll(including);
    expect(store.lists.feedUrls(including)).toEqual([`${elsewhere.origin}/x.xml`]);
  });

  it('is back for everyone when it is public again, and the owner’s river stays private', async () => {
    host({ isPrivate: true });
    await poll();
    host({ isPrivate: false });
    await poll();
    expect(await leaksTo(undefined, ['/r/bob/his/river.json'])).toHaveLength(1);
    expect(await leaksTo(ada, ['/r/ada/hers/river.json'])).toHaveLength(1);
    expect(await leaksTo(undefined, ['/r/ada/hers/river.json'])).toEqual([]);
    const { id } = store.rivers.findBySlug(ada, 'hers')!;
    await browser(ada).post(`/rivers/${id}`, { url: list, slug: 'hers', visibility: 'public' });
    expect(await leaksTo(undefined, ['/r/ada/hers/river.json'])).toHaveLength(1);
  });
});

describe('a river of one’s own private list', () => {
  it('cannot be made public, and its form says why', async () => {
    await follow(ada, 'mine');
    const { id } = store.rivers.findBySlug(ada, 'mine')!;
    const form = await page(ada, `/rivers/${id}/edit`);
    expect(form).toMatch(/value="public"[^>]* disabled/);
    expect(form).toContain('The list is private in OpmlWomp');
    await browser(ada).post(`/rivers/${id}`, { url: list, slug: 'mine', visibility: 'public' });
    expect(store.rivers.getOwned(ada, id).isPrivate).toBe(true);
  });

  it('becomes private when it was asked to be public before the list was read', async () => {
    await follow(ada, 'mine', { isPrivate: false });
    expect(store.rivers.findBySlug(ada, 'mine')?.isPrivate).toBe(true);
    expect(await leaksTo(undefined, waysTo('ada', 'mine'))).toEqual([]);
  });
});

describe('a list that stops being shared', () => {
  beforeEach(async () => {
    await follow(ada, 'mine');
    host({ isShared: false });
    now += MINUTE;
    await poll();
  });

  it('is not shown or its feeds read any more, and its owner sees why', async () => {
    expect(store.feeds.due(new Date(now + 1e10).toISOString(), 10)).toEqual([]);
    const river = await (await browser(ada).get('/r/ada/mine/river.json')).text();
    expect(river).not.toMatch(/canary/i);
    for (const path of ['/', '/r/ada/mine/']) {
      const shown = await page(ada, path);
      expect(shown).toContain('It is no longer shared with RiverWomp');
      expect(shown).toContain('Canary list');
      expect(shown).not.toMatch(/canary (feed|post)/i);
    }
    const again = await make(ada);
    expect([again.status, again.river.list]).toEqual([
      200,
      { state: 'not-found', message: LIST_NO_LONGER_SHARED },
    ]);
  });

  it('does not show its title to others when its owner also makes a public river of it', async () => {
    await follow(ada, 'open', { isPrivate: false });
    expect((await app.request('/r/ada/open/')).status).toBe(200);
    expect(await leaksTo(undefined, [...waysTo('ada', 'open'), '/r/ada/'])).toEqual([]);
  });

  it('is back at once, posts included, when it is shared again and asked for', async () => {
    host({ isShared: true });
    const { status, river } = await make(ada);
    expect([status, river.list]).toEqual([200, { state: 'read' }]);
    expect(store.items.forRiver(store.visibility.visibleList(list, ada)!.key, 10)).toHaveLength(1);
  });
});

describe('making a river through the API', () => {
  it('has the list read before it answers', async () => {
    const { status, river } = await make(ada);
    expect([status, river.title, river.list]).toEqual([201, 'Canary list', { state: 'read' }]);
  });

  it('reads a list again that someone else was refused just before', async () => {
    await follow(bob, 'typed');
    expect((await make(ada)).river.list).toEqual({ state: 'read' });
  });

  it('tells a list that it may not read from one that it cannot get now', async () => {
    host({ isShared: false });
    expect((await make(ada)).river.list.state).toBe('not-found');
    opmlWomp.isDown = true;
    const other = `${opmlWomp.origin}/l/ada/other.opml`;
    expect((await make(ada, other)).river.list).toEqual({
      state: 'failed',
      message: 'Could not read the list: HTTP 503',
    });
  });
});

describe('an address that changes hands', () => {
  it('shows the new owner’s private list to the new owner alone', async () => {
    await follow(ada, 'mine');
    await follow(bob, 'his');
    host({ owner: bob, body: opml('Bob’s', outline('bobs')) });
    await poll();
    await poll();
    expect(await leaksTo(ada, ['/r/ada/mine/river.json'])).toEqual([]);
    expect(await leaksTo(bob, waysTo('bob', 'his'))).toEqual([]);
    const shown = async (person: OwnerId, slug: string) =>
      (await browser(person).get(`/r/${nameOf(person)}/${slug}/river.json`)).text();
    expect(await shown(bob, 'his')).toContain('bobs.xml');
    expect(await shown(ada, 'mine')).not.toContain('bobs.xml');
    expect(await page(ada, '/r/ada/mine/')).toContain('It is no longer shared with RiverWomp');
  });
});

describe('RiverWomp’s token', () => {
  const tokensAt = (site: Site) =>
    site.asked.filter(({ headers }) => headers.authorization !== undefined).map(({ path }) => path);

  it('goes to OpmlWomp for the list alone, not to another site, an include or its own redirect', async () => {
    const included = `${opmlWomp.origin}/l/ada/included.opml`;
    host({ body: opml('Canary list', include(included), include(`${elsewhere.origin}/i.opml`)) });
    host({}, '/l/ada/included.opml');
    opmlWomp.pages.set('/l/ada/moved.opml', { status: 302, location: `${elsewhere.origin}/m` });
    await follow(ada, 'mine');
    await follow(ada, 'elsewhere', { address: `${elsewhere.origin}/l/ada/blogs.opml` });
    await follow(ada, 'moved', { address: `${opmlWomp.origin}/l/ada/moved.opml` });
    await follow(ada, 'slashes', {
      address: `${opmlWomp.origin}//${new URL(elsewhere.origin).host}/x.opml`,
    });
    expect(tokensAt(elsewhere)).toEqual([]);
    expect(elsewhere.asked.map(({ path }) => path)).toEqual(
      expect.arrayContaining(['/i.opml', '/l/ada/blogs.opml', '/m']),
    );
    expect(tokensAt(opmlWomp)).toEqual([PATH]);
  });

  it('is not carried through a redirect that OpmlWomp gives to the token itself', async () => {
    await follow(ada, 'mine');
    opmlWomp.lists.clear();
    opmlWomp.pages.set(PATH, { status: 302, location: `${elsewhere.origin}/stolen` });
    await poll();
    expect(opmlWomp.requestsFor(PATH).at(-2)).toBe('token');
    expect(tokensAt(elsewhere)).toEqual([]);
  });

  it('is not believed about an owner that another site names', async () => {
    elsewhere.pages.set('/x.opml', { status: 200, body: opml('X', outline('x')) });
    await follow(ada, 'x', { isPrivate: false, address: `${elsewhere.origin}/x.opml` });
    expect(store.rivers.findBySlug(ada, 'x')?.isPrivate).toBe(false);
  });
});

describe('without a token', () => {
  it('reads public lists as before, and says that a private one is not there', async () => {
    authWomp.state = 'not-approved';
    host({ isPrivate: false }, '/l/ada/open.opml');
    await follow(bob, 'open', { address: `${opmlWomp.origin}/l/ada/open.opml` });
    expect(authWomp.asked).toBe(0);
    await follow(ada, 'mine');
    expect((await make(ada)).river.list.state).toBe('not-found');
    authWomp.state = 'approved';
    expect((await make(ada)).river.list.state).toBe('read');
  });

  it('says only that there is no list, with a sign-in server that knows no womps', async () => {
    authWomp.state = 'no-womps';
    await follow(ada, 'mine');
    expect((await make(ada)).river.list).toEqual({
      state: 'failed',
      message: 'Could not read the list: HTTP 404',
    });
    expect(authWomp.asked).toBe(0);
  });

  it.each(['down', 'not-approved'] as const)(
    'keeps what the owner had while AuthWomp is %s, and notices a list made public',
    async (state) => {
      await follow(ada, 'mine');
      // A token that is still good would be used.
      now += MINUTE;
      const stale = authWomp;
      stale.state = state;
      const fresh = new Poller({
        store,
        config: openConfig({ OPMLWOMP_URL: opmlWomp.origin, ALLOW_PRIVATE_NETWORKS: 'true' }),
        push: { syncList: async () => {}, syncFeed: async () => {}, drop: async () => {} } as never,
        askOpmlWomp: stale.caller(opmlWomp.origin),
        clock: new Clock(() => new Date(now)),
        log: () => {},
        onFeedUpdated: () => {},
      });
      await fresh.refreshList(list);
      expect(await leaksTo(ada, ['/r/ada/mine/river.json'])).toHaveLength(1);
      expect(await page(ada, '/')).toContain('Could not read the list');
      expect(await leaksTo(bob, waysTo('ada', 'mine'))).toEqual([]);
      host({ isPrivate: false });
      await fresh.refreshList(list);
      expect(store.visibility.visibleList(list, ada)).toEqual({ key: list, address: list });
      expect(await page(ada, '/')).not.toContain('Could not read the list');
      await fresh.stop();
    },
  );

  it('keeps everything while OpmlWomp is down', async () => {
    await follow(ada, 'mine');
    opmlWomp.isDown = true;
    await poll();
    expect(await leaksTo(ada, ['/r/ada/mine/river.json'])).toHaveLength(1);
  });
});

describe('a notice that a list changed', () => {
  const notify = (url: unknown, authorization = 'Bearer riverwomp.lists.notify from opmlwomp') =>
    app.request('/api/list-changes', {
      method: 'POST',
      headers: { authorization },
      body: JSON.stringify({ url }),
    });
  const eventually = (what: () => void) => expect.poll(() => (what(), true)).toBe(true);

  it('has the list asked for again, soon after the last time', async () => {
    host({ isShared: false });
    await follow(ada, 'mine');
    host({ isShared: true });
    now += 10_000;
    expect((await notify(list)).status).toBe(204);
    await eventually(() =>
      expect(store.lists.feedUrls(store.visibility.visibleList(list, ada)!.key)).toHaveLength(1),
    );
  });

  it('answers the same for a list that nobody follows, and asks for nothing', async () => {
    expect((await notify(list)).status).toBe(204);
    expect(opmlWomp.asked).toEqual([]);
  });

  it.each([['https://other.example/l/ada/blogs.opml'], ['nonsense'], [3], [undefined]])(
    'refuses %s, which is no list of OpmlWomp',
    async (url) => expect((await notify(url)).status).toBe(400),
  );

  it('needs a token for it', async () => {
    expect((await notify(list, 'nothing')).status).toBe(401);
    expect((await notify(list, 'Bearer riverwomp.rivers.write for id-ada')).status).toBe(403);
  });

  it('waits a moment when many come, and asks once', async () => {
    await follow(ada, 'mine');
    const before = opmlWomp.asked.length;
    for (let n = 0; n < 20; n++) await notify(list);
    expect(opmlWomp.asked).toHaveLength(before);
  });
});

describe('refreshing a river', () => {
  const refresh = (id: string, person: OwnerId, feed = 'new') =>
    app.request(`/api/rivers/${id}/refresh`, {
      method: 'POST',
      headers: { authorization: `Bearer riverwomp.rivers.write for ${person} from reader` },
      body: JSON.stringify({ feedUrl: `${elsewhere.origin}/${feed}.xml` }),
    });
  const readTitles = () => store.feeds.syncedFor(copyOfAda()).map(({ title }) => title);
  const addNewFeed = () => {
    const body = CANARY_FEED.replace('Canary feed', 'New feed');
    elsewhere.pages.set('/new.xml', { status: 200, body });
    elsewhere.delayMs = 100;
  };
  const copyOfAda = () => store.privateLists.copyFor(ada, list)!.key;

  it('reads a feed that the list just got before it answers', async () => {
    const { river } = await make(ada);
    await poller.checkFeed(`${elsewhere.origin}/canary.xml`);
    addNewFeed();
    host({ body: opml('Canary list', outline('canary'), outline('new')) });
    expect((await refresh(river.id, ada)).status).toBe(204);
    expect(readTitles()).toEqual(['Canary feed', 'New feed']);
  });

  it('reads it also when the list has just turned private', async () => {
    host({ isPrivate: false });
    await follow(ada, 'mine', { isPrivate: false });
    const [river] = store.rivers.listFor(ada);
    addNewFeed();
    host({ isPrivate: true, body: opml('Canary list', outline('canary'), outline('new')) });
    await refresh(river!.id, ada);
    expect(readTitles()).toEqual(['Canary feed', 'New feed']);
  });

  it('is only for its owner', async () => {
    const { river } = await make(ada);
    expect((await refresh(river.id, bob)).status).toBe(404);
  });
});
