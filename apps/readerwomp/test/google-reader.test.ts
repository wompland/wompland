import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { personId } from '../src/person.ts';
import { APP_URL, labApp } from './lab-app.ts';
import { ADA, Lab } from './lab.ts';
import { HttpError, NetNewsWire } from './net-news-wire.ts';

const SERVER = '/api/greader.php';

let lab: Lab;
let app: ReturnType<typeof labApp>;
let device: NetNewsWire;

beforeEach(async () => {
  lab = new Lab();
  app = labApp({ ...lab, clock: () => lab.now });
  await publishSome();
  device = await signedIn(await newPassword());
});

/** Two feeds, one in a folder with a name that is hard to send, and three posts. */
async function publishSome(): Promise<void> {
  lab.changeList({ folders: [{ id: 'news', title: 'News & C++ 100%' }] });
  const a = lab.addFeed('https://a.example/', 'news');
  const b = lab.addFeed('https://b.example/');
  for (const guid of ['a1', 'a2']) lab.riverWomp.publish(a, guid);
  lab.riverWomp.publish(b, 'b1');
  await lab.sync();
}

/** RiverWomp finds the feed at https://new.example/ in the list, with one post. */
function readNewFeed(): void {
  lab.riverWomp.publish(lab.riverWomp.addFeed('https://new.example/'), 'new1');
}

async function open(path: string, person = 'ada'): Promise<string> {
  return (await app.request(path, { headers: { 'x-person': person } })).text();
}

async function submit(path: string, fields: Record<string, string> = {}, person = 'ada') {
  return app.request(path, {
    method: 'POST',
    headers: { 'x-person': person, origin: APP_URL },
    body: new URLSearchParams(fields),
  });
}

/** Makes an app password on the settings page, as a person does. */
async function newPassword(name = 'NetNewsWire', person = 'ada'): Promise<string> {
  const response = await submit('/settings/app-passwords', { name }, person);
  return /select-all">([\da-z-]{34})</.exec(await response.text())![1]!;
}

const nnw = (password: string, address = 'home') =>
  new NetNewsWire(async (path, init) => {
    const headers = { ...(init.headers as Record<string, string>), 'x-address': address };
    return app.request(SERVER + path, { ...init, headers });
  }, password);

async function signedIn(password: string): Promise<NetNewsWire> {
  const newDevice = nnw(password);
  await newDevice.signIn();
  return newDevice;
}

const status = (code: number) => (error: unknown) =>
  error instanceof HttpError && error.status === code;

const foldersOf = (feed: string) => device.feeds.get(feed)?.folders;

describe('reading in an app', () => {
  it('has the feeds in their folders, and the posts', async () => {
    await device.refresh();
    assert.deepEqual(device.folders, ['News & C++ 100%']);
    assert.deepEqual(
      [...device.feeds.values()],
      [
        {
          title: 'Title of https://a.example/',
          url: 'https://a.example/',
          folders: device.folders,
        },
        { title: 'Title of https://b.example/', url: 'https://b.example/', folders: [] },
      ],
    );
    assert.deepEqual(device.titles('isRead', false), ['Title of a1', 'Title of a2', 'Title of b1']);
    const entry = device.articles.get(device.idOf('Title of a1'))!;
    assert.equal(entry.summary.content, '<p>a1</p>');
    assert.equal(entry.alternate[0]?.href, 'https://post.example/a1');
    assert.equal(entry.published, lab.now.getTime() / 1000);
    assert.equal(device.feeds.has(entry.origin.streamId), true);
  });

  it('shows on the web what an app read and starred, and the other way around', async () => {
    await device.refresh();
    await device.mark([device.idOf('Title of a1')], 'read', true);
    await device.mark([device.idOf('Title of b1')], 'starred', true);
    assert.doesNotMatch(await open('/'), /Title of a1/);
    assert.match(await open('/?view=starred'), /Title of b1/);

    await submit('/marks', {
      read: device.idOf('Title of a2'),
      unstar: device.idOf('Title of b1'),
    });
    await submit('/marks', { unread: device.idOf('Title of a1') });
    await device.refreshStatuses();
    assert.deepEqual(device.titles('isRead', true), ['Title of a2']);
    assert.deepEqual(device.titles('isStarred', true), []);
  });

  it('gets only what is new, also what came in the second of the last time', async () => {
    await device.refresh();
    lab.riverWomp.publish(lab.riverWomp.feeds[0]!, 'late', new Date('2020-01-01'));
    await lab.sync();
    assert.ok((await device.ids('all')).length >= 1);
    lab.pass({ minutes: 1 });
    await device.ids('all');
    assert.deepEqual(await device.ids('all'), []);
  });

  it('gets every id over several pages', async () => {
    for (let i = 0; i < 2500; i++) lab.riverWomp.publish(lab.riverWomp.feeds[0]!, `many-${i}`);
    await lab.sync();
    assert.equal(new Set(await device.ids('unread')).size, 2503);
  });

  it('takes changes to posts that are not there, and leaves those out of contents', async () => {
    await device.refresh();
    const post = device.idOf('Title of a1');
    await device.mark(
      [...Array.from({ length: 999 }, (_, i) => String(900_000 + i)), post],
      'read',
      true,
    );
    assert.deepEqual(await device.contents(['900000', '4611686018427000001']), []);
    assert.equal(
      (await device.contents([post]))[0]?.categories.includes('user/-/state/com.google/read'),
      true,
    );
  });

  it('cleans posts as the web reader does, and passes on their files', async () => {
    const post = lab.riverWomp.publish(lab.riverWomp.feeds[0]!, 'hostile');
    Object.assign(lab.riverWomp.posts.get(post.id)!, {
      contentHtml:
        '<p onclick="x()">Hi<script>x()</script></p><iframe src="https://x.example"></iframe>',
      link: 'https://x.example/"onmouseover="x()',
      enclosure: { url: 'https://x.example/a.mp3', type: 'audio/mpeg', length: 5 },
    });
    await lab.sync();
    await device.refresh();
    const entry = device.articles.get(device.idOf('Title of hostile'))!;
    assert.equal(entry.summary.content, '<p>Hi</p>');
    assert.equal(entry.alternate[0]?.href, 'https://x.example/%22onmouseover=%22x()');
    assert.deepEqual(entry.enclosure, [{ href: 'https://x.example/a.mp3', type: 'audio/mpeg' }]);
  });

  it('refuses to give more posts at once than it has memory for', async () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => String(i + 1));
    assert.equal((await device.contents(ids(250))).length, 3);
    await assert.rejects(device.contents(ids(251)), status(400));
  });

  it('refuses a stream that is not there, rather than saying that it is empty', async () => {
    await assert.rejects(device.ids({ feed: 'user/-/state/com.google/other' }), status(400));
  });
});

describe('changing feeds in an app', () => {
  it('adds, moves, renames and removes a feed at once', async () => {
    const feed = await device.addFeed('https://new.example/?a=1&b=2', 'Fun & games');
    await device.readFeeds();
    assert.deepEqual(foldersOf(feed), ['Fun & games']);

    await device.moveFeed(feed, 'Fun & games', 'Other');
    await device.renameFeed(feed, 'Mine & <b>, 100% + ünï');
    await device.readFeeds();
    assert.deepEqual(foldersOf(feed), ['Other']);
    assert.equal(device.feeds.get(feed)?.title, 'Mine & <b>, 100% + ünï');
    await device.readFolders();
    assert.equal(device.folders.includes('Fun & games'), false, 'a folder without feeds');

    await device.removeFeed(feed);
    await device.removeFeed(feed);
    assert.deepEqual(
      lab.list.feeds.map(({ feedUrl }) => feedUrl),
      ['https://a.example/', 'https://b.example/'],
    );
    assert.equal(
      await device.addFeed('https://new.example/?a=1&b=2', 'Other'),
      feed,
      'same number',
    );
  });

  it('has the posts of a new feed as soon as it is added', async () => {
    const asked: string[] = [];
    lab.riverWomp.onRefresh = (feedUrl) => {
      asked.push(feedUrl);
      readNewFeed();
    };
    await device.addFeed('https://new.example/', 'Other');
    assert.ok(device.titles('isRead', false).includes('Title of new1'));
    assert.deepEqual(asked, ['https://new.example/']);
  });

  it('has them also when a sync was running that asked for posts too early', async () => {
    let syncing: Promise<void> | undefined;
    lab.riverWomp.onRefresh = async () => {
      const hasAsked = Promise.withResolvers<void>();
      const mayGoOn = Promise.withResolvers<void>();
      lab.riverWomp.onRequest = async (path) => {
        if (!path.includes('/feeds')) return;
        lab.riverWomp.onRequest = () => {};
        hasAsked.resolve();
        await mayGoOn.promise;
        throw new Error('timeout');
      };
      syncing = lab.sync();
      await hasAsked.promise;
      readNewFeed();
      setImmediate(mayGoOn.resolve);
    };
    await device.addFeed('https://new.example/', 'Other');
    await syncing;
    assert.ok(device.titles('isRead', false).includes('Title of new1'));
  });

  it('adds a feed without its posts while RiverWomp is away', async () => {
    lab.riverWomp.failure = 502;
    const feed = await device.addFeed('https://new.example/', 'Other');
    assert.deepEqual(foldersOf(feed), []);
    assert.equal(lab.list.feeds.length, 3);
  });

  it('does not wait for ever for the posts of a new feed', async () => {
    lab.riverWomp.onRefresh = () => new Promise(() => {});
    await device.addFeed('https://new.example/', 'Other');
    assert.equal(device.feeds.size, 3);
  });

  it('renames a folder, and removes it with its feeds', async () => {
    await device.renameFolder('News & C++ 100%', 'A + B & C');
    await device.refresh();
    assert.deepEqual(device.folders, ['A + B & C']);
    await device.removeFolder('A + B & C');
    await device.removeFolder('A + B & C');
    assert.deepEqual(lab.list.folders, []);
    assert.deepEqual(lab.list.feeds.length, 1);
  });

  it('says that a feed was not found', async () => {
    lab.opmlWomp.emptyAddresses.add('https://empty.example/');
    await assert.rejects(device.addFeed('https://empty.example/', 'Other'), /couldn’t be found/);
  });

  it('refuses to change what an included list brings', async () => {
    const included = { folder: 'Shared', from: 'https://list.example/x.opml' };
    lab.riverWomp.addFeed('https://included.example/', included);
    await lab.sync();
    await device.refresh();
    const [feed] = [...device.feeds].find(([, { folders }]) => folders.includes('Shared'))!;
    for (const change of [
      () => device.removeFeed(feed),
      () => device.moveFeed(feed, 'Shared', 'Other'),
      () => device.renameFolder('Shared', 'Mine'),
      () => device.removeFolder('Shared'),
    ]) {
      await assert.rejects(change, status(409));
    }
    await device.refresh();
    assert.deepEqual(foldersOf(feed), ['Shared']);
  });

  it('changes nothing while OpmlWomp is away, and goes on showing posts', async () => {
    await device.refresh();
    const [feed] = device.feeds.keys();
    lab.opmlWomp.failure = new Response('', { status: 502 });
    await assert.rejects(device.removeFeed(feed!), status(503));
    await assert.rejects(device.addFeed('https://new.example/', 'Other'), status(503));
    await device.refresh();
    assert.equal(device.feeds.size, 2);
    assert.equal(device.titles('isRead', false).length, 3);
  });

  it('imports an OPML file, but for the feeds that are not found', async () => {
    lab.opmlWomp.emptyAddresses.add('https://gone.example/');
    const feeds = Array.from(
      { length: 20 },
      (_, i) =>
        `<outline type="rss" text="Feed ${i}" xmlUrl="https://import${i}.example/?a&amp;b"/>`,
    );
    await device.importOpml(
      `<?xml version="1.0"?><opml version="2.0"><head/><body>
        <outline text="Imported &amp; more">${feeds.join('')}</outline>
        <outline type="rss" text="Gone" xmlUrl="https://gone.example/"/></body></opml>`,
    );
    await device.readFeeds();
    const imported = [...device.feeds.values()].filter(({ folders }) =>
      folders.includes('Imported & more'),
    );
    assert.equal(imported.length, 20);
    assert.ok(
      imported.some(
        ({ title, url }) => title === 'Feed 7' && url === 'https://import7.example/?a&b',
      ),
    );
    await assert.rejects(device.importOpml('<html></html>'), status(400));
  });
});

describe('app passwords', () => {
  it('are shown once, listed with their name, and stored only as hashes', async () => {
    const password = await newPassword('My <phone>');
    const settings = await open('/settings');
    assert.match(settings, /https:\/\/reader\.example\/api\/greader\.php/);
    assert.match(settings, /My &lt;phone&gt;[\s\S]*Not used yet[\s\S]*NetNewsWire[\s\S]*Last used/);
    assert.equal(settings.includes(password), false);
    assert.equal(JSON.stringify(lab.store.appPasswords.of(ADA)).includes(password), false);
    assert.equal(lab.store.appPasswords.personWith('password', password, lab.now), undefined);
  });

  it('need a name', async () => {
    const response = await submit('/settings/app-passwords', { name: ' ' });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /aria-invalid="true"/);
  });

  it('work however they are typed', async () => {
    const password = await newPassword();
    await nnw(` ${password.toUpperCase().replaceAll('-', '')} `).signIn();
  });

  it('are revoked one by one, which ends the token too', async () => {
    const other = await signedIn(await newPassword('Other'));
    const [newest, oldest] = lab.store.appPasswords.of(ADA);
    await submit(`/settings/app-passwords/${newest!.id}/revoke`, {}, 'bea');
    await other.refresh();
    await submit(`/settings/app-passwords/${newest!.id}/revoke`);
    await assert.rejects(other.refresh(), status(401));
    await assert.rejects(other.signIn(), status(401));
    await device.refresh();
    assert.deepEqual(lab.store.appPasswords.of(ADA), [{ ...oldest, lastUsedAt: lab.now }]);
  });

  it('are limited in how many wrong ones an address can try', async () => {
    const password = await newPassword();
    for (let i = 0; i < 10; i++) {
      await assert.rejects(nnw(`wrong-${i}`, 'stranger').signIn(), status(401));
    }
    await assert.rejects(nnw(password, 'stranger').signIn(), status(429));
    await nnw(password, 'home').signIn();
    lab.pass({ minutes: 10 });
    await nnw(password, 'stranger').signIn();
  });

  it('do not lock a home out when a revoked app there goes on trying', async () => {
    for (let i = 0; i < 50; i++) await assert.rejects(nnw('revoked').signIn(), status(401));
    await signedIn(await newPassword());
  });

  it('let nobody in without one', async () => {
    for (const path of ['tag/list', 'subscription/list', 'token', 'stream/items/ids?s=feed/1']) {
      const response = await app.request(`${SERVER}/reader/api/0/${path}`, {
        // A session is no way in here, and neither is someone else's header.
        headers: { 'x-person': 'ada', authorization: 'GoogleLogin auth=ada' },
      });
      assert.equal(response.status, 401, path);
    }
  });
});

describe('another person', () => {
  it('gets nothing of someone else’s, whatever ids they send', async () => {
    await device.refresh();
    const bea = personId('bea');
    lab.store.setups.keepConnection(bea, {
      refreshToken: 'connection of ada',
      scopes: [],
      connectedAt: lab.now,
    });
    lab.opmlWomp.lists.bea = [];
    lab.store.setups.linkList(bea, 'list');
    lab.store.setups.keepRiver(bea, { id: 'river', isOurs: false }, new Date(0));
    const link = { person: bea, listId: 'list', riverId: 'river' };
    lab.store.syncs.begin(link);
    lab.store.syncs.keepList(bea, { ...lab.list, updatedAt: '2026-12-01T00:00:00Z' } as never);

    const beas = await signedIn(await newPassword('Phone', 'bea'));
    const [adasFeed] = device.feeds.keys();
    const adasPosts = [...device.articles.keys()];
    assert.deepEqual(await beas.contents(adasPosts), []);
    assert.deepEqual(await beas.ids({ feed: adasFeed! }), []);
    await beas.mark(adasPosts, 'read', true);
    await beas.mark(adasPosts, 'starred', true);
    await beas.removeFeed(adasFeed!);
    await assert.rejects(beas.renameFeed(adasFeed!, 'Bea’s'), status(409));
    await device.refresh();
    assert.equal(device.feeds.size, 2);
    assert.deepEqual(device.titles('isRead', true), []);
    assert.deepEqual(device.titles('isStarred', true), []);
  });
});

describe('losing access', () => {
  const lose = () => {
    lab.opmlWomp.refusal = lab.riverWomp.refusal = 'invalid_grant';
  };
  const regain = () => {
    lab.opmlWomp.refusal = lab.riverWomp.refusal = undefined;
  };

  it('stops the person’s apps after the next sync, sign-in included', async () => {
    lose();
    lab.pass({ minutes: 5 });
    await lab.syncs.syncDue();
    await assert.rejects(device.refresh(), status(401));
    await assert.rejects(device.signIn(), status(403));
  });

  it('ends when AuthWomp lets the person in again, without waiting for a sync', async () => {
    lose();
    await lab.sync();
    regain();
    await device.signIn();
    await device.refresh();
    assert.equal(device.feeds.size, 2);
  });

  it('does not come back because AuthWomp is away', async () => {
    lose();
    await lab.sync();
    lab.opmlWomp.refusal = lab.riverWomp.refusal = 'temporarily_unavailable';
    await lab.sync();
    await assert.rejects(device.refresh(), status(401));
    await assert.rejects(device.signIn(), status(403));
  });

  it('is not what an AuthWomp that is away means', async () => {
    lab.opmlWomp.refusal = lab.riverWomp.refusal = 'temporarily_unavailable';
    for (let hour = 0; hour < 48; hour++) {
      lab.pass({ minutes: 60 });
      await lab.syncs.syncDue();
    }
    await device.signIn();
    await device.refresh();
    assert.equal(device.titles('isRead', false).length, 3);
  });
});

describe('without a list', () => {
  it('fails rather than say that there are no feeds', async () => {
    lab.store.setups.unlinkList(ADA);
    await assert.rejects(device.readFeeds(), status(503));
    await assert.rejects(device.signIn(), status(503));
    lab.store.setups.linkList(ADA, 'another');
    lab.followLongAgo('another river');
    await assert.rejects(device.readFeeds(), status(503));
  });
});
