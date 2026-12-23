import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { personId } from '../src/person.ts';
import { AppLab } from './app-lab.ts';
import { listFeed, type StoredList } from './support.ts';

const RIVERWOMP_URL = 'https://river.example';
const PRIVATE_URL = 'https://opml.example/l/private.opml';

let lab: AppLab;
let privateList: StoredList;

beforeEach(() => {
  lab = new AppLab();
  lab.connect('ada');
  privateList = {
    id: 'private',
    title: 'Private',
    private: true,
    feeds: [listFeed('https://a.example/')],
  };
  lab.opmlWomp.lists.ada = [{ id: 'public', title: 'Public' }, privateList];
});

const choose = (list: string) => lab.submit('/setup/list', { list });
const again = () => lab.submit('/setup/river');
const riverUrls = () => lab.riverWomp.rivers.map(({ listUrl }) => listUrl);

describe('having RiverWomp follow the list', () => {
  it('shares a private list with RiverWomp and leads to its posts', async () => {
    lab.riverWomp.publish(lab.riverWomp.addFeed('https://a.example/'), 'hello');
    assert.equal((await choose('private')).location, '/');
    assert.deepEqual(privateList.sharedWith, [RIVERWOMP_URL]);
    assert.deepEqual(riverUrls(), [PRIVATE_URL]);
    assert.match((await lab.open('/')).body, /Title of hello/);
  });

  it('shares nothing for a public list', async () => {
    assert.equal((await choose('public')).location, '/');
    assert.equal(lab.opmlWomp.lists.ada?.[0]?.sharedWith, undefined);
    assert.deepEqual(riverUrls(), ['https://opml.example/l/public.opml']);
  });

  it('says that the first posts are on their way', async () => {
    await choose('private');
    assert.match((await lab.open('/')).body, /data-first-posts[\s\S]*Getting your posts/);
    lab.riverWomp.publish(lab.riverWomp.addFeed('https://a.example/'), 'hello');
    await lab.submit('/refresh');
    assert.doesNotMatch((await lab.open('/')).body, /data-first-posts/);
  });

  it('says that a list without feeds needs some', async () => {
    privateList.feeds = [];
    await choose('private');
    assert.match((await lab.open('/')).body, /Your list has no feeds yet/);
  });

  it('makes one river when the form is sent from two tabs', async () => {
    const answers = await Promise.all([choose('private'), choose('private'), again()]);
    assert.deepEqual(
      answers.map(({ location }) => location),
      ['/', '/', '/'],
    );
    assert.deepEqual(riverUrls(), [PRIVATE_URL]);
  });

  it('leaves nothing behind when another tab unlinks the list meanwhile', async () => {
    await Promise.all([choose('private'), lab.submit('/settings/unlink')]);
    const isLinked = lab.store.setups.of(personId('ada')).listId !== undefined;
    assert.equal(lab.riverWomp.rivers.length, isLinked ? 1 : 0);
  });

  it('sends nobody without a chosen list on to RiverWomp', async () => {
    assert.equal((await again()).location, '/');
    assert.equal((await lab.open('/')).location, '/setup');
    assert.deepEqual(riverUrls(), []);
  });
});

describe('a list that could not be followed', () => {
  const assertCanGoOn = async () => {
    assert.match((await lab.open('/setup')).body, /Private[\s\S]*Get my posts/);
    assert.equal((await again()).location, '/');
    assert.equal(lab.riverWomp.rivers.length, 1);
    assert.equal((await lab.open('/setup')).location, '/');
  };

  it('stays chosen while OpmlWomp has no settings for RiverWomp', async () => {
    lab.opmlWomp.sharingWomps = [];
    const { status, body } = await choose('private');
    assert.equal(status, 503);
    assert.match(body, /RIVERWOMP_CLIENT_ID[\s\S]*Get my posts/);
    assert.deepEqual(riverUrls(), []);
    lab.opmlWomp.sharingWomps = [RIVERWOMP_URL];
    await assertCanGoOn();
  });

  it('stays chosen while RiverWomp is away', async () => {
    lab.riverWomp.failure = 502;
    assert.match((await choose('private')).body, /RiverWomp did not give an answer/);
    lab.riverWomp.failure = undefined;
    await assertCanGoOn();
  });

  it('stays chosen while RiverWomp is too old', async () => {
    lab.riverWomp.failure = 404;
    assert.match((await choose('private')).body, /It needs an update/);
    lab.riverWomp.failure = undefined;
    await assertCanGoOn();
  });

  it('goes on with the river that RiverWomp made before its answer was lost', async () => {
    lab.riverWomp.rivers = [{ id: 'lost', listUrl: PRIVATE_URL, isOurs: true }];
    await choose('private');
    await lab.submit('/settings/unlink');
    assert.deepEqual(riverUrls(), []);
  });

  it('asks to connect again when that was not approved', async () => {
    lab.connect('ada', ['opmlwomp.lists.read', 'opmlwomp.lists.write', 'opmlwomp.lists.share']);
    lab.riverWomp.refusal = 'invalid_scope';
    const { body } = await choose('private');
    assert.match(
      body,
      /RiverWomp: create private rivers[\s\S]*\/auth\/connect[\s\S]*Connect again/,
    );
    assert.doesNotMatch(body, /does not let ReaderWomp use RiverWomp/, 'said twice');
    assert.match((await lab.open('/settings')).body, /you have to connect again/);
    lab.connect('ada');
    lab.riverWomp.refusal = undefined;
    assert.doesNotMatch((await lab.open('/setup')).body, /Connect again/);
    await assertCanGoOn();
  });

  it('says what an admin can do when RiverWomp may not read shared lists', async () => {
    lab.riverWomp.canRead = () => false;
    const { body } = await choose('private');
    assert.match(body, /No list[\s\S]*https:\/\/auth\.example\/admin/);
    assert.doesNotMatch(body, /still has to follow it/);
    lab.riverWomp.canRead = () => true;
    assert.equal((await again()).location, '/');
    assert.equal(lab.riverWomp.rivers.length, 1);
  });

  it('can be exchanged for another one', async () => {
    lab.riverWomp.failure = 502;
    await choose('private');
    lab.riverWomp.failure = undefined;
    assert.equal((await lab.submit('/setup/unlink')).location, '/setup');
    assert.equal((await choose('public')).location, '/');
  });

  it('can be exchanged when it is gone from OpmlWomp', async () => {
    lab.riverWomp.failure = 502;
    await choose('private');
    lab.opmlWomp.lists.ada = [{ id: 'public', title: 'Public' }];
    lab.riverWomp.failure = undefined;
    assert.match((await again()).body, /no longer in OpmlWomp[\s\S]*Choose another list/);
  });
});

describe('a list that stops working later', () => {
  it('that became private is shared with one click', async () => {
    const list = lab.opmlWomp.lists.ada![0]!;
    await choose('public');
    list.private = true;
    lab.riverWomp.error = 'There is no list there';
    await lab.submit('/refresh');
    for (const path of ['/', '/settings']) {
      const { body } = await lab.open(path);
      assert.match(body, /Your list is private in OpmlWomp[\s\S]*Let RiverWomp read it/);
      assert.doesNotMatch(body, /There is no list there/);
    }
    lab.riverWomp.error = null;
    assert.equal((await again()).location, '/');
    assert.deepEqual(list.sharedWith, [RIVERWOMP_URL]);
    assert.doesNotMatch((await lab.open('/')).body, /Your list is private/);
    assert.equal(lab.riverWomp.rivers.length, 1);
  });

  it('gets a new river when the person removed it in RiverWomp', async () => {
    await choose('private');
    lab.riverWomp.rivers = [];
    await lab.submit('/refresh');
    assert.match((await lab.open('/')).body, /no longer has the river[\s\S]*Make it again/);
    assert.equal((await again()).location, '/');
    assert.doesNotMatch((await lab.open('/')).body, /no longer has the river/);
  });

  it('gets one river for its new address, and the one for the old address goes', async () => {
    await choose('private');
    lab.riverWomp.rivers[0]!.listUrl = 'https://opml.example/l/old-address.opml';
    await again();
    assert.deepEqual(riverUrls(), [PRIVATE_URL]);
  });

  it('keeps its river while RiverWomp has no API for posts, and says so', async () => {
    await choose('private');
    lab.riverWomp.failure = 404;
    await lab.submit('/refresh');
    const { body } = await lab.open('/');
    assert.match(body, /can’t give posts yet/);
    assert.doesNotMatch(body, /Make it again|stopped working/);
  });
});

describe('unlinking the list', () => {
  it('removes the river that ReaderWomp made, and keeps the list', async () => {
    await choose('private');
    const { body } = await lab.open('/settings');
    assert.match(body, /ReaderWomp made for it in RiverWomp is removed/);
    assert.match(body, /can still read the list[\s\S]*https:\/\/opml\.example\/lists\/private/);
    assert.equal((await lab.submit('/settings/unlink')).location, '/settings');
    assert.deepEqual(riverUrls(), []);
    assert.equal(lab.opmlWomp.lists.ada?.length, 2);
  });

  it('keeps a river that the person had before', async () => {
    lab.riverWomp.rivers = [{ id: 'hers', listUrl: PRIVATE_URL, isOurs: false }];
    await choose('private');
    assert.match((await lab.open('/settings')).body, /Your river of it in RiverWomp stays/);
    await lab.submit('/settings/unlink');
    assert.deepEqual(riverUrls(), [PRIVATE_URL]);
  });

  it('keeps a river that the person made theirs since', async () => {
    await choose('private');
    lab.riverWomp.rivers[0]!.isOurs = false;
    assert.equal((await lab.submit('/settings/unlink')).location, '/settings');
    assert.equal(lab.riverWomp.rivers.length, 1);
  });

  it('works while RiverWomp is away, and says that the river is still there', async () => {
    await choose('private');
    lab.riverWomp.failure = 502;
    const { location } = await lab.submit('/settings/unlink');
    const { body } = await lab.open(location!);
    assert.match(body, /did not remove the private river[\s\S]*not chosen a list/);
    lab.riverWomp.failure = undefined;
    await choose('private');
    assert.equal(lab.riverWomp.rivers.length, 1);
    await lab.submit('/settings/unlink');
    assert.deepEqual(riverUrls(), []);
  });
});
