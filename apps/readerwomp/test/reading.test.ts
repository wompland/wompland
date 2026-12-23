import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { RiverFeed } from '@wompland/domain';

import { personId } from '../src/person.ts';
import type { PostScope } from '../src/posts.ts';
import { ADA, EVERYTHING, guidOf, Lab } from './lab.ts';

const BOB = personId('bob');
const NEWS: PostScope = { kind: 'folder', title: 'News' };

let lab: Lab;
let blog: RiverFeed;
let paper: RiverFeed;

beforeEach(async () => {
  lab = new Lab();
  lab.changeList({
    folders: [
      { id: 'news', title: 'News' },
      { id: 'empty', title: 'Empty' },
    ],
  });
  blog = lab.addFeed('https://blog.example/');
  paper = lab.addFeed('https://paper.example/', 'news');
  const shared = lab.riverWomp.addFeed('https://shared.example/', {
    folder: 'News',
    from: 'https://list.example/',
  });
  hoursAgo(blog, 'blog 3', 3);
  hoursAgo(paper, 'paper 2', 2);
  hoursAgo(shared, 'shared 1', 1);
  await lab.sync();
});

const hoursAgo = (feed: RiverFeed, guid: string, hours: number) =>
  lab.riverWomp.publish(feed, guid, new Date(lab.now.getTime() - hours * 3_600_000));

const feedOf = (url: string): PostScope => {
  const feed = lab.subscriptions().feeds.find((candidate) => candidate.url === url);
  return { kind: 'feed', feedId: feed!.id };
};

describe('lists of posts', () => {
  it('are of everything, a feed or a folder, with the feeds of included lists', () => {
    assert.deepEqual(lab.guids('all'), ['shared 1', 'paper 2', 'blog 3']);
    assert.deepEqual(lab.guids('all', NEWS), ['shared 1', 'paper 2']);
    assert.deepEqual(lab.guids('all', feedOf('https://blog.example/')), ['blog 3']);
  });

  it('are unread, starred or all', () => {
    lab.read('blog 3');
    lab.star('paper 2');
    assert.deepEqual(lab.guids('unread'), ['shared 1', 'paper 2']);
    assert.deepEqual(lab.guids('starred'), ['paper 2']);
    assert.deepEqual(lab.guids('starred', feedOf('https://blog.example/')), []);
    lab.star('paper 2', false);
    assert.deepEqual(lab.guids('starred'), []);
  });

  for (const order of ['newest', 'oldest'] as const) {
    it(`give every post once in pages, the ${order} first, also when posts are read between`, async () => {
      // All at the same moment, so that only their ids keep them apart.
      for (let n = 0; n < 7; n++) hoursAgo(blog, `same ${n}`, 5);
      await lab.sync();
      const all = lab.guids('unread');
      const seen: string[] = [];
      let after;
      do {
        const request = { view: 'unread', scope: EVERYTHING, order, limit: 3, after } as const;
        const page = lab.store.posts.page(ADA, request);
        seen.push(...page.posts.map(({ link }) => guidOf(link)));
        lab.store.posts.setRead(
          ADA,
          page.posts.map(({ id }) => id),
          true,
          lab.now,
        );
        after = page.next;
      } while (after !== undefined);
      assert.deepEqual(seen, order === 'newest' ? all : all.toReversed());
    });
  }

  it('do not keep a post on top that its feed dates in the future', async () => {
    hoursAgo(blog, 'tomorrow', -20);
    lab.pass({ minutes: 5 });
    hoursAgo(blog, 'now', 0);
    await lab.sync();
    assert.deepEqual(lab.guids('all').slice(0, 2), ['now', 'tomorrow']);
  });
});

describe('lists of ids', () => {
  const ids = (request = {}) =>
    lab.store.posts.ids(ADA, { view: 'all', scope: EVERYTHING, ...request });

  it('go on below the last id of the page before', () => {
    const all = ids();
    assert.deepEqual(
      all,
      all.toSorted((a, b) => b - a),
    );
    assert.deepEqual([...ids({ limit: 2 }), ...ids({ limit: 2, before: all[1] })], all);
  });

  it('give what arrived since a moment, that moment included, whatever its date', async () => {
    lab.pass({ days: 1 });
    hoursAgo(paper, 'late', 20 * 24);
    await lab.sync();
    const receivedSince = lab.now;
    assert.deepEqual(ids({ receivedSince }), [lab.idOf('late')]);
    lab.pass({ days: 1 });
    assert.deepEqual(ids({ receivedSince: lab.now }), []);
  });
});

describe('marking', () => {
  it('passes over ids that are not there', () => {
    lab.store.posts.setRead(ADA, [999_999, lab.idOf('blog 3')], true, lab.now);
    lab.store.posts.setStarred(ADA, [999_999], true, lab.now);
    assert.deepEqual(lab.guids('unread'), ['shared 1', 'paper 2']);
  });

  it('can make a post unread again', () => {
    lab.read('blog 3');
    lab.store.posts.setRead(ADA, [lab.idOf('blog 3')], false, lab.now);
    assert.equal(lab.guids('unread').length, 3);
  });

  it('all read covers a feed, a folder or everything', () => {
    const { posts } = lab.store;
    posts.markAllRead(ADA, feedOf('https://blog.example/'), lab.now, lab.now);
    assert.deepEqual(lab.guids('unread'), ['shared 1', 'paper 2']);
    posts.setRead(ADA, [lab.idOf('blog 3')], false, lab.now);
    posts.markAllRead(ADA, NEWS, lab.now, lab.now);
    assert.deepEqual(lab.guids('unread'), ['blog 3']);
    posts.markAllRead(ADA, EVERYTHING, lab.now, lab.now);
    assert.deepEqual(lab.guids('unread'), []);
  });

  it('all read leaves what arrived after the page, even in the same millisecond', async () => {
    const page = { view: 'unread', scope: EVERYTHING, order: 'newest', limit: 10 } as const;
    const { until } = lab.store.posts.page(ADA, page);
    hoursAgo(blog, 'older, but later', 9);
    await lab.sync();
    lab.store.posts.markAllRead(ADA, EVERYTHING, until, lab.now);
    assert.deepEqual(lab.guids('unread'), ['older, but later']);
  });
});

describe('subscriptions', () => {
  it('count unread posts, once for a feed that is in two folders', async () => {
    lab.riverWomp.feeds
      .find(({ url }) => url === 'https://shared.example/')!
      .folders.push({ title: 'Friends', includedFrom: null });
    paper.folders.push({ title: 'Friends', includedFrom: 'https://list.example/' as never });
    await lab.sync();
    const { folders, unread } = lab.subscriptions();
    assert.equal(unread, 3);
    assert.deepEqual(folders, [
      { title: 'Empty', listFolderId: 'empty', unread: 0 },
      { title: 'Friends', listFolderId: null, unread: 1 },
      { title: 'News', listFolderId: 'news', unread: 2 },
    ]);
  });

  it('tell the person’s own feeds from those of included lists', () => {
    const own = lab.subscriptions().feeds.map(({ url, listFeedId }) => [url, listFeedId !== null]);
    assert.deepEqual(Object.fromEntries(own), {
      'https://blog.example/': true,
      'https://paper.example/': true,
      'https://shared.example/': false,
    });
  });

  it('change at once with the list, without waiting for RiverWomp', async () => {
    lab.riverWomp.failure = 503;
    lab.pass({ minutes: 1 });
    lab.changeList({ feeds: lab.list.feeds.filter(({ feedUrl }) => feedUrl !== blog.url) });
    await lab.syncs.syncList(ADA);
    assert.deepEqual(lab.guids('all'), ['shared 1', 'paper 2']);
  });
});

it('nobody sees or changes the posts of someone else', () => {
  const { posts } = lab.store;
  const ids = posts.ids(ADA, { view: 'all', scope: EVERYTHING });
  assert.deepEqual(posts.byIds(BOB, ids), []);
  assert.deepEqual(posts.ids(BOB, { view: 'all', scope: feedOf('https://blog.example/') }), []);
  assert.deepEqual(posts.ids(BOB, { view: 'all', scope: NEWS }), []);
  posts.setRead(BOB, ids, true, lab.now);
  posts.markAllRead(BOB, feedOf('https://blog.example/'), lab.now, lab.now);
  assert.equal(lab.guids('unread').length, 3);
});
