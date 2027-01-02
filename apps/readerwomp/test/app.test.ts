import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { headerSignIn } from '@wompland/oidc-client/testing';
import type { SignIn } from '../src/http/app.ts';
import { OpmlLists } from '../src/opml-lists.ts';
import { CONNECTION_SCOPES } from '../src/permissions.ts';
import { personId } from '../src/person.ts';
import { AppLab } from './app-lab.ts';
import { listFeed } from './support.ts';

let lab: AppLab;

beforeEach(() => {
  lab = new AppLab();
});

describe('someone who is not signed in', () => {
  it('reads what ReaderWomp is on the homepage, and is sent to sign in elsewhere', async () => {
    const home = await lab.app.request('/');
    assert.match(await home.text(), /works like a mailbox/);
    assert.equal((await lab.app.request('/settings')).headers.get('location'), '/auth/login');
    assert.equal(await (await lab.app.request('/healthz')).text(), 'ok');
  });
});

describe('with a sign-in server that cannot connect it to other apps', () => {
  it('says so on every page, and names and offers nothing that cannot work', async () => {
    lab = new AppLab({ ...headerSignIn, connectsWomps: false });
    for (const path of ['/', '/setup', '/settings']) {
      const { status, body } = await lab.open(path);
      assert.equal(status, 200);
      assert.match(body, /ReaderWomp cannot work here/);
      assert.doesNotMatch(body, /OpmlWomp|RiverWomp|\/auth\/connect/);
    }
    assert.equal((await lab.app.request('/')).headers.get('location'), '/auth/login');
  });
});

describe('setting up', () => {
  it('starts with connecting where AuthWomp wants to ask', async () => {
    assert.equal((await lab.open('/')).location, '/setup');
    const { body } = await lab.open('/setup');
    assert.match(body, /href="\/auth\/connect\?return_to=%2Fsetup"/);
    assert.doesNotMatch(body, /role="status"/);
  });

  it('uses one of the person’s lists', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    assert.match((await lab.open('/setup')).body, /value="blogs"[\s\S]*Blogs[\s\S]*1 feed/);
    assert.equal((await lab.submit('/setup/list', { list: 'blogs' })).location, '/');
    assert.match(
      (await lab.open('/')).body,
      /href="https:\/\/opml\.example\/lists\/blogs"[\s\S]*Manage feeds in OpmlWomp/,
    );
    assert.equal((await lab.open('/setup')).location, '/');
  });

  it('makes a list for someone who has none', async () => {
    lab.connect('ada');
    const { body } = await lab.open('/setup');
    assert.match(body, /You have no lists yet/);
    assert.doesNotMatch(body, /type="radio"/);
    assert.equal((await lab.submit('/setup/new-list', { title: 'My feeds' })).location, '/');
    assert.match((await lab.open('/settings')).body, /My feeds/);
    assert.equal(lab.opmlWomp.lists.ada?.[0]?.private, true);
  });

  it('does not take a public list for the new one, which is private', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'public', title: 'My feeds' }];
    const { status, body } = await lab.submit('/setup/new-list', { title: 'My feeds' });
    assert.equal(status, 409);
    assert.match(body, /Choose another name/);
  });

  it('makes one list when the first try failed after OpmlWomp made it', async () => {
    lab.connect('ada');
    await new OpmlLists(lab.opmlWomp).create({ refreshToken: 'connection of ada' }, 'My feeds');
    await lab.submit('/setup/new-list', { title: 'My feeds' });
    assert.equal(lab.opmlWomp.lists.ada?.length, 1);
    assert.match((await lab.open('/settings')).body, /My feeds/);
  });

  it('keeps the first list when a second one is sent after it', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [
      { id: 'blogs', title: 'Blogs' },
      { id: 'news', title: 'News' },
    ];
    await lab.submit('/setup/list', { list: 'blogs' });
    assert.equal((await lab.submit('/setup/list', { list: 'news' })).location, '/');
    assert.equal((await lab.submit('/setup/new-list', { title: 'More' })).location, '/');
    assert.match((await lab.open('/settings')).body, />Blogs</);
    assert.equal(lab.opmlWomp.lists.ada.length, 2);
  });

  it('does not link a list of someone else', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.bob = [{ id: 'secrets', title: 'Secrets' }];
    const { status, body } = await lab.submit('/setup/list', { list: 'secrets' });
    assert.equal(status, 404);
    assert.match(body, /no longer in OpmlWomp/);
    assert.equal((await lab.open('/')).location, '/setup');
  });

  it('asks for another name when OpmlWomp cannot use this one', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    const taken = await lab.submit('/setup/new-list', { title: 'blogs!' });
    assert.equal(taken.status, 409);
    assert.match(taken.body, /value="blogs!"[\s\S]*Choose another name/);
    assert.equal((await lab.submit('/setup/new-list', { title: '!' })).status, 400);
  });

  it('goes on when OpmlWomp is back after it was away', async () => {
    lab.connect('ada');
    for (const failure of [
      new Response('Bad gateway', { status: 502 }),
      Response.json({ error: 'Sign in to continue' }, { status: 401 }),
      Response.json({ something: 'else' }),
    ]) {
      lab.opmlWomp.failure = failure;
      const { status, body } = await lab.open('/setup');
      assert.equal(status, 503);
      assert.match(body, /did not give an answer[\s\S]*Try again/);
    }
    lab.opmlWomp.failure = undefined;
    assert.equal((await lab.open('/setup')).status, 200);
  });

  it('refuses a form that another site sends', async () => {
    lab.connect('ada');
    const fields = { title: 'My feeds' };
    const { status } = await lab.submit('/setup/new-list', fields, {
      origin: 'https://evil.example',
    });
    assert.equal(status, 403);
    assert.equal(lab.opmlWomp.lists.ada, undefined);
  });
});

describe('a connection that is not allowed, or not there', () => {
  it('names everything that is missing, and who can allow it', async () => {
    const { body } = await lab.open('/setup?connect=not-allowed');
    assert.match(body, /OpmlWomp: read your lists[\s\S]*RiverWomp: create private rivers/);
    assert.match(body, /admin of AuthWomp[\s\S]*href="https:\/\/auth\.example\/admin"/);
  });

  it('stays at connecting while lists are not allowed', async () => {
    lab.connect('ada', ['riverwomp.rivers.read', 'riverwomp.rivers.write']);
    const { body } = await lab.open('/setup');
    assert.match(body, /OpmlWomp: read your lists/);
    assert.doesNotMatch(body, /RiverWomp: read your rivers/);
    assert.match(body, /\/auth\/connect/);
  });

  it('lets the person choose a list while only RiverWomp is missing, and says so', async () => {
    lab.connect('ada', ['opmlwomp.lists.read', 'opmlwomp.lists.write', 'opmlwomp.lists.share']);
    const { body } = await lab.open('/setup');
    assert.match(body, /RiverWomp: read your rivers/);
    assert.match(body, /Create list/);
  });

  it('says so when the person did not agree', async () => {
    assert.match((await lab.open('/setup?connect=cancelled')).body, /did not connect/);
    assert.match((await lab.open('/setup?connect=other-person')).body, /someone other than/);
    lab.connect('ada');
    lab.opmlWomp.refusal = 'invalid_grant';
    assert.match(
      (await lab.open('/setup?connect=other-person')).body,
      /someone other than/,
      'also when the connection of before has ended',
    );
  });

  it('offers to connect again once it has ended and there was no new one', async () => {
    lab.connect('ada');
    lab.opmlWomp.refusal = 'invalid_grant';
    assert.match(
      (await lab.open('/setup')).body,
      /connection has ended[\s\S]*\/auth\/connect[\s\S]*Try again/,
    );
    lab.store.setups.linkList(personId('ada'), 'blogs');
    assert.match((await lab.open('/settings')).body, /connection has ended[\s\S]*Connect again/);
  });

  it('says that it has ended also when it lacked a permission', async () => {
    lab.connect('ada', ['opmlwomp.lists.read', 'opmlwomp.lists.write', 'opmlwomp.lists.share']);
    lab.opmlWomp.refusal = 'invalid_grant';
    const { body } = await lab.open('/setup');
    assert.match(body, /connection has ended[\s\S]*RiverWomp: read your rivers/);
  });

  it('says that an admin can help when AuthWomp refuses a token for OpmlWomp', async () => {
    lab.connect('ada');
    lab.opmlWomp.refusal = 'invalid_scope';
    assert.match((await lab.open('/setup')).body, /An admin of AuthWomp can allow that/);
  });
});

describe('a connection that ReaderWomp gets by itself', () => {
  let returnsTo: (string | undefined)[];

  /** Stands for AuthWomp: `connect` is what happens on the way there and back. */
  const connectingWith = (connect: () => void): SignIn => {
    let hasTried = false;
    return {
      ...headerSignIn,
      connectSilently: (c, returnTo) => {
        if (hasTried) return Promise.resolve(undefined);
        hasTried = true;
        returnsTo.push(returnTo);
        connect();
        return Promise.resolve(c.redirect('/via-authwomp'));
      },
    };
  };
  const renewed = () => {
    lab.opmlWomp.refusal = undefined;
    lab.riverWomp.refusal = undefined;
    lab.store.setups.keepConnection(personId('ada'), {
      refreshToken: 'connection of ada',
      scopes: CONNECTION_SCOPES,
      connectedAt: new Date(Date.now() + 1000),
    });
  };

  beforeEach(() => {
    returnsTo = [];
    lab = new AppLab(connectingWith(renewed));
  });

  it('lets setup start at choosing a list', async () => {
    assert.equal((await lab.open('/setup')).location, '/via-authwomp');
    const { body } = await lab.open('/setup');
    assert.match(body, /aria-current="step"[\s\S]*1\. Choose your list/);
    assert.doesNotMatch(body, /connect/i);
  });

  it('is replaced when it lacks a scope, in setup and in settings', async () => {
    for (const path of ['/setup', '/settings']) {
      lab = new AppLab(connectingWith(renewed));
      lab.connect('ada', ['opmlwomp.lists.read', 'opmlwomp.lists.write']);
      assert.equal((await lab.open(path)).location, '/via-authwomp');
      assert.doesNotMatch((await lab.open(path)).body, /does not let ReaderWomp/);
    }
  });

  it('is replaced when it has ended, also when a form finds that out', async () => {
    lab.connect('ada');
    lab.opmlWomp.refusal = 'invalid_grant';
    const { location } = await lab.submit('/setup/new-list', { title: 'Birds' });
    assert.equal(location, '/via-authwomp');
    assert.deepEqual(returnsTo, ['/setup?title=Birds']);
    const { body } = await lab.open('/setup?title=Birds');
    assert.match(body, /value="Birds"[\s\S]*Create list/, 'keeps what was typed');
  });

  it('is replaced from the reader, which then says nothing about it', async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    await lab.submit('/setup/list', { list: 'blogs' });
    lab.opmlWomp.refusal = 'invalid_grant';
    lab.riverWomp.refusal = 'invalid_grant';
    await lab.submit('/refresh');
    assert.equal((await lab.open('/')).location, '/via-authwomp');
    const { status, body } = await lab.open('/');
    assert.equal(status, 200);
    assert.doesNotMatch(body, /stopped working|Connect again/);
  });

  it('is asked for once, and the page then says what is wrong', async () => {
    lab = new AppLab(connectingWith(() => undefined));
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    await lab.submit('/setup/list', { list: 'blogs' });
    lab.opmlWomp.refusal = 'invalid_grant';
    await lab.submit('/refresh');
    assert.equal((await lab.open('/')).location, '/via-authwomp');
    assert.match((await lab.open('/')).body, /connection has ended[\s\S]*Connect again/);
    assert.match((await lab.open('/?connect=other-person')).body, /someone other than/);
    assert.match((await lab.open('/settings')).body, /connection has ended[\s\S]*Connect again/);
  });
});

describe('settings', () => {
  beforeEach(() => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    lab.store.setups.linkList(personId('ada'), 'blogs');
  });

  it('shows the list, and says nothing of a connection that works', async () => {
    const { body } = await lab.open('/settings');
    assert.match(body, /Blogs[\s\S]*https:\/\/opml\.example\/l\/blogs\.opml/);
    assert.doesNotMatch(body, /connect/i);
  });

  it('unlinks the list, which stays in OpmlWomp, and keeps the connection', async () => {
    assert.equal((await lab.submit('/settings/unlink')).location, '/settings');
    assert.equal((await lab.submit('/settings/unlink')).location, '/settings');
    assert.match((await lab.open('/settings')).body, /not chosen a list/);
    assert.equal(lab.opmlWomp.lists.ada?.length, 1);
    assert.match((await lab.open('/setup')).body, /Blogs/);
  });

  it('can still unlink a list that is gone, or while OpmlWomp is away', async () => {
    lab.opmlWomp.lists.ada = [];
    assert.match((await lab.open('/settings')).body, /no longer in OpmlWomp[\s\S]*Unlink list/);
    lab.opmlWomp.failure = new Response('', { status: 502 });
    assert.match((await lab.open('/settings')).body, /did not give an answer[\s\S]*Unlink list/);
  });

  it('shows nobody the setup of someone else', async () => {
    assert.match(
      (await lab.open('/settings', 'bob')).body,
      /not chosen a list[\s\S]*not connected/,
    );
    await lab.submit('/settings/unlink', {}, { person: 'bob' });
    assert.match((await lab.open('/settings')).body, /Blogs/);
  });
});

describe('posts', () => {
  beforeEach(async () => {
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [
      { id: 'blogs', title: 'Blogs', feeds: [listFeed('https://a.example/')] },
    ];
    await lab.submit('/setup/list', { list: 'blogs' });
    lab.riverWomp.publish(lab.riverWomp.addFeed('https://a.example/'), 'hello');
    assert.equal((await lab.submit('/refresh')).location, '/');
  });

  it('come with a refresh, and settings say how many there are', async () => {
    assert.match((await lab.open('/')).body, /Title of hello/);
    const { body } = await lab.open('/settings');
    assert.match(body, /has 1 feed and 1 unread post for you[\s\S]*just now/);
  });

  it('stay when RiverWomp breaks, and the pages say so and why', async () => {
    lab.riverWomp.failure = 502;
    await lab.submit('/refresh');
    for (const path of ['/', '/settings']) {
      const { body } = await lab.open(path);
      assert.match(body, /RiverWomp stopped working[\s\S]*did not give an answer/);
      assert.doesNotMatch(body, /OpmlWomp stopped working/);
    }
    lab.riverWomp.failure = undefined;
    await lab.submit('/refresh');
    assert.doesNotMatch((await lab.open('/')).body, /stopped working/);
  });

  it('stay when OpmlWomp breaks, and the pages say so and why', async () => {
    lab.opmlWomp.failure = new Response('', { status: 502 });
    await lab.submit('/refresh');
    const { body } = await lab.open('/');
    assert.match(body, /OpmlWomp stopped working[\s\S]*did not give an answer/);
    assert.doesNotMatch(body, /RiverWomp stopped working/);
  });

  it('pass on what RiverWomp says is wrong with the list', async () => {
    lab.riverWomp.error = 'The list is <private>';
    await lab.submit('/refresh');
    assert.match(
      (await lab.open('/')).body,
      /cannot read your list now: The list is &lt;private&gt;/,
    );
  });
});
