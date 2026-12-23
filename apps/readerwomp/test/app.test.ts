import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { PersonScope } from '@wompland/domain';

import { Store } from '../src/db/store.ts';
import { FeedIcons } from '../src/feed-icons.ts';
import { createApp } from '../src/http/app.ts';
import { OpmlLists } from '../src/opml-lists.ts';
import { CONNECTION_SCOPES } from '../src/permissions.ts';
import { personId } from '../src/person.ts';
import { Rivers } from '../src/rivers.ts';
import { Syncs } from '../src/syncs.ts';
import { FakeRiverWomp } from './fake-river-womp.ts';
import { FakeOpmlWomp, headerSignIn, listFeed } from './support.ts';

const APP_URL = 'https://reader.example';
const clock = () => new Date();

let store: Store;
let opmlWomp: FakeOpmlWomp;
let riverWomp: FakeRiverWomp;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  opmlWomp = new FakeOpmlWomp();
  riverWomp = new FakeRiverWomp(clock);
  const opmlLists = new OpmlLists(opmlWomp);
  const rivers = new Rivers(riverWomp);
  app = createApp({
    store,
    config: {
      signIn: { issuer: 'https://auth.example', clientId: 'reader', appUrl: APP_URL },
      opmlWompUrl: 'https://opml.example',
    },
    signIn: headerSignIn,
    opmlLists,
    syncs: new Syncs({ store, opmlLists, rivers, clock }),
    icons: new FeedIcons(rivers, clock),
  });
});

const connect = (person: string, scopes: PersonScope[] = CONNECTION_SCOPES) =>
  store.setups.keepConnection(personId(person), {
    refreshToken: `connection of ${person}`,
    scopes,
    connectedAt: new Date('2026-12-01T12:00:00Z'),
  });

interface Answer {
  status: number;
  location: string | null;
  body: string;
}

async function answerOf(response: Response): Promise<Answer> {
  const { status, headers } = response;
  return { status, location: headers.get('location'), body: await response.text() };
}

const open = async (path: string, person = 'ada') =>
  answerOf(await app.request(path, { headers: { 'x-person': person } }));

const submit = async (
  path: string,
  fields: Record<string, string> = {},
  { person = 'ada', origin = APP_URL } = {},
) =>
  answerOf(
    await app.request(path, {
      method: 'POST',
      headers: { 'x-person': person, origin },
      body: new URLSearchParams(fields),
    }),
  );

describe('someone who is not signed in', () => {
  it('reads what ReaderWomp is on the homepage, and is sent to sign in elsewhere', async () => {
    const home = await app.request('/');
    assert.match(await home.text(), /works like a mailbox/);
    assert.equal((await app.request('/settings')).headers.get('location'), '/auth/login');
    assert.equal(await (await app.request('/healthz')).text(), 'ok');
  });
});

describe('setting up', () => {
  it('starts with connecting', async () => {
    assert.equal((await open('/')).location, '/setup');
    const { body } = await open('/setup');
    assert.match(body, /href="\/auth\/connect\?return_to=%2Fsetup"/);
    assert.doesNotMatch(body, /role="status"/);
  });

  it('uses one of the person’s lists', async () => {
    connect('ada');
    opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    assert.match((await open('/setup')).body, /value="blogs"[\s\S]*Blogs[\s\S]*1 feed/);
    assert.equal((await submit('/setup/list', { list: 'blogs' })).location, '/');
    assert.match((await open('/')).body, /https:\/\/opml\.example\/lists\/blogs">Blogs/);
    assert.equal((await open('/setup')).location, '/');
  });

  it('makes a list for someone who has none', async () => {
    connect('ada');
    const { body } = await open('/setup');
    assert.match(body, /You have no lists yet/);
    assert.doesNotMatch(body, /type="radio"/);
    assert.equal((await submit('/setup/new-list', { title: 'My feeds' })).location, '/');
    assert.match((await open('/')).body, /My feeds/);
  });

  it('makes one list when the first try failed after OpmlWomp made it', async () => {
    connect('ada');
    await new OpmlLists(opmlWomp).create({ refreshToken: 'connection of ada' }, 'My feeds');
    await submit('/setup/new-list', { title: 'My feeds' });
    assert.equal(opmlWomp.lists.ada?.length, 1);
    assert.match((await open('/')).body, /My feeds/);
  });

  it('keeps the first list when a second one is sent after it', async () => {
    connect('ada');
    opmlWomp.lists.ada = [
      { id: 'blogs', title: 'Blogs' },
      { id: 'news', title: 'News' },
    ];
    await submit('/setup/list', { list: 'blogs' });
    assert.equal((await submit('/setup/list', { list: 'news' })).location, '/');
    assert.equal((await submit('/setup/new-list', { title: 'More' })).location, '/');
    assert.match((await open('/')).body, />Blogs</);
    assert.equal(opmlWomp.lists.ada.length, 2);
  });

  it('does not link a list of someone else', async () => {
    connect('ada');
    opmlWomp.lists.bob = [{ id: 'secrets', title: 'Secrets' }];
    const { status, body } = await submit('/setup/list', { list: 'secrets' });
    assert.equal(status, 404);
    assert.match(body, /no longer in OpmlWomp/);
    assert.equal((await open('/')).location, '/setup');
  });

  it('asks for another name when OpmlWomp cannot use this one', async () => {
    connect('ada');
    opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    const taken = await submit('/setup/new-list', { title: 'blogs!' });
    assert.equal(taken.status, 409);
    assert.match(taken.body, /value="blogs!"[\s\S]*Choose another name/);
    assert.equal((await submit('/setup/new-list', { title: '!' })).status, 400);
  });

  it('goes on when OpmlWomp is back after it was away', async () => {
    connect('ada');
    for (const failure of [
      new Response('Bad gateway', { status: 502 }),
      Response.json({ error: 'Sign in to continue' }, { status: 401 }),
      Response.json({ something: 'else' }),
    ]) {
      opmlWomp.failure = failure;
      const { status, body } = await open('/setup');
      assert.equal(status, 503);
      assert.match(body, /did not give an answer[\s\S]*Try again/);
    }
    opmlWomp.failure = undefined;
    assert.equal((await open('/setup')).status, 200);
  });

  it('refuses a form that another site sends', async () => {
    connect('ada');
    const fields = { title: 'My feeds' };
    const { status } = await submit('/setup/new-list', fields, { origin: 'https://evil.example' });
    assert.equal(status, 403);
    assert.equal(opmlWomp.lists.ada, undefined);
  });
});

describe('a connection that is not allowed, or not there', () => {
  it('names everything that is missing, and who can allow it', async () => {
    const { body } = await open('/setup?connect=not-allowed');
    assert.match(body, /OpmlWomp: read your lists[\s\S]*RiverWomp: create private rivers/);
    assert.match(body, /admin of AuthWomp[\s\S]*href="https:\/\/auth\.example\/admin"/);
  });

  it('stays at connecting while lists are not allowed', async () => {
    connect('ada', ['riverwomp.rivers.read', 'riverwomp.rivers.write']);
    const { body } = await open('/setup');
    assert.match(body, /OpmlWomp: read your lists/);
    assert.doesNotMatch(body, /RiverWomp: read your rivers/);
    assert.match(body, /\/auth\/connect/);
  });

  it('lets the person choose a list while only RiverWomp is missing, and says so', async () => {
    connect('ada', ['opmlwomp.lists.read', 'opmlwomp.lists.write', 'opmlwomp.lists.share']);
    const { body } = await open('/setup');
    assert.match(body, /RiverWomp: read your rivers/);
    assert.match(body, /Create list/);
  });

  it('says so when the person did not agree', async () => {
    assert.match((await open('/setup?connect=cancelled')).body, /did not connect/);
    assert.match((await open('/setup?connect=other-person')).body, /someone other than/);
  });

  it('offers to connect again once it has ended', async () => {
    connect('ada');
    opmlWomp.refusal = 'invalid_grant';
    assert.match((await open('/setup')).body, /connection has ended[\s\S]*\/auth\/connect/);
    store.setups.linkList(personId('ada'), 'blogs');
    assert.match((await open('/')).body, /connection has ended/);
    assert.match((await open('/settings')).body, /connection has ended[\s\S]*Connect again/);
  });

  it('says that an admin can help when AuthWomp refuses a token for OpmlWomp', async () => {
    connect('ada');
    opmlWomp.refusal = 'invalid_scope';
    assert.match((await open('/setup')).body, /An admin of AuthWomp can allow that/);
  });
});

describe('settings', () => {
  beforeEach(() => {
    connect('ada');
    opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    store.setups.linkList(personId('ada'), 'blogs');
  });

  it('shows the list and the connection', async () => {
    const { body } = await open('/settings');
    assert.match(body, /Blogs[\s\S]*https:\/\/opml\.example\/l\/blogs\.opml/);
    assert.match(body, /Connected since[\s\S]*2026-12-01/);
  });

  it('unlinks the list, which stays in OpmlWomp, and keeps the connection', async () => {
    assert.equal((await submit('/settings/unlink')).location, '/settings');
    assert.equal((await submit('/settings/unlink')).location, '/settings');
    assert.match((await open('/settings')).body, /not chosen a list[\s\S]*Connected since/);
    assert.equal(opmlWomp.lists.ada?.length, 1);
    assert.match((await open('/setup')).body, /Blogs/);
  });

  it('can still unlink a list that is gone, or while OpmlWomp is away', async () => {
    opmlWomp.lists.ada = [];
    assert.match((await open('/settings')).body, /no longer in OpmlWomp[\s\S]*Unlink list/);
    opmlWomp.failure = new Response('', { status: 502 });
    assert.match((await open('/settings')).body, /did not give an answer[\s\S]*Unlink list/);
  });

  it('shows nobody the setup of someone else', async () => {
    assert.match((await open('/settings', 'bob')).body, /not chosen a list[\s\S]*not connected/);
    await submit('/settings/unlink', {}, { person: 'bob' });
    assert.match((await open('/settings')).body, /Blogs/);
  });
});

describe('posts', () => {
  beforeEach(async () => {
    connect('ada');
    opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs', feeds: [listFeed('https://a.example/')] }];
    store.setups.linkList(personId('ada'), 'blogs');
    store.setups.keepRiver(personId('ada'), 'river');
    riverWomp.publish(riverWomp.addFeed('https://a.example/'), 'hello');
    assert.equal((await submit('/refresh')).location, '/');
  });

  it('come with a refresh, and settings say how many there are', async () => {
    assert.match((await open('/')).body, /Title of hello/);
    const { body } = await open('/settings');
    assert.match(body, /has 1 feed and 1 unread post for you[\s\S]*just now/);
  });

  it('stay when RiverWomp breaks, and the pages say so and why', async () => {
    riverWomp.failure = 502;
    await submit('/refresh');
    for (const path of ['/', '/settings']) {
      const { body } = await open(path);
      assert.match(body, /RiverWomp stopped working[\s\S]*did not give an answer/);
      assert.doesNotMatch(body, /OpmlWomp stopped working/);
    }
    riverWomp.failure = undefined;
    await submit('/refresh');
    assert.doesNotMatch((await open('/')).body, /stopped working/);
  });

  it('stay when OpmlWomp breaks, and the pages say so and why', async () => {
    opmlWomp.failure = new Response('', { status: 502 });
    await submit('/refresh');
    const { body } = await open('/');
    assert.match(body, /OpmlWomp stopped working[\s\S]*did not give an answer/);
    assert.doesNotMatch(body, /RiverWomp stopped working/);
  });

  it('pass on what RiverWomp says is wrong with the list', async () => {
    riverWomp.error = 'The list is <private>';
    await submit('/refresh');
    assert.match((await open('/')).body, /cannot read your list now: The list is &lt;private&gt;/);
  });

  it('are not promised to someone without a river', async () => {
    connect('bob');
    opmlWomp.lists.bob = [{ id: 'mine', title: 'Mine' }];
    store.setups.linkList(personId('bob'), 'mine');
    await submit('/refresh', {}, { person: 'bob' });
    assert.match((await open('/', 'bob')).body, /cannot do that yet/);
  });
});
