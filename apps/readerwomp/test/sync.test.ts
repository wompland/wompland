import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { RiverFeed } from '@wompland/domain';

import { ADA, EVERYTHING, Lab } from './lab.ts';
import { listFeed } from './support.ts';

let folder: string;
let lab: Lab;
let blog: RiverFeed;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'readerwomp-'));
  lab = new Lab(join(folder, 'readerwomp.db'));
  blog = lab.addFeed('https://blog.example/feed');
});

afterEach(() => {
  lab.syncs.stop();
  lab.store.close();
  rmSync(folder, { recursive: true });
});

const river = () => lab.riverWomp;
const daysAgo = (days: number) => new Date(lab.now.getTime() - days * 86_400_000);
const publish = (...guids: string[]) => guids.map((guid) => river().publish(blog, guid));

/** RiverWomp offers the posts of these feeds, but leaves them out when it names its feeds. */
function offerUnnamed(...feeds: RiverFeed[]): void {
  const offered = [...river().feeds];
  const named = offered.filter((feed) => !feeds.includes(feed));
  river().onRequest = (path) => {
    river().feeds.splice(0, Infinity, ...(path.includes('/feeds') ? named : offered));
  };
}

describe('syncing', () => {
  it('brings new posts, and changes those that were edited without losing what was done', async () => {
    const [first] = publish('one', 'two');
    await lab.sync();
    const id = lab.idOf('one');
    lab.read('one');
    lab.star('one');
    river().edit(first!, '<p>better</p>');
    publish('three');
    await lab.sync();
    const post = lab.store.posts.byIds(ADA, [id])[0]!;
    assert.deepEqual(
      [post.contentHtml, post.isRead, post.isStarred],
      ['<p>better</p>', true, true],
    );
    assert.deepEqual(lab.guids('unread').sort(), ['three', 'two']);
  });

  it('misses nothing when posts arrive and change between pages', async () => {
    river().pageSize = 3;
    const posts = publish(...Array.from({ length: 10 }, (_, n) => `early ${n}`));
    let requests = 0;
    river().onRequest = () => {
      requests++;
      if (requests === 3) river().edit(posts[0]!, '<p>edited</p>');
      if (requests === 4) publish('late');
    };
    await lab.sync();
    assert.equal(lab.guids('all').length, 11);
    const edited = lab.store.posts.byIds(ADA, [lab.idOf('early 0')])[0];
    assert.equal(edited?.contentHtml, '<p>edited</p>');
  });

  it('waits with the posts of a feed that RiverWomp does not name yet', async () => {
    river().onRequest = (path) => {
      if (!path.includes('/posts') || river().feeds.length > 1) return;
      river().publish(lab.addFeed('https://new.example/'), 'in a new feed');
    };
    await lab.sync();
    lab.pass({ minutes: 5 });
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['in a new feed']);
  });

  it('goes on without the posts of a feed that left, and has them once it is back', async () => {
    const left = lab.addFeed('https://left.example/feed');
    await lab.sync();
    river().publish(left, 'of the feed that left');
    publish('of the blog');
    offerUnnamed(left);
    await lab.sync();
    assert.equal(lab.state().riverWomp?.problem, undefined);
    assert.deepEqual(lab.guids('unread'), ['of the blog']);
    river().onRequest = () => {};
    river().returnFeed(left);
    await lab.sync();
    assert.deepEqual(lab.guids('unread').sort(), ['of the blog', 'of the feed that left']);
  });

  it('waits with the posts of an unknown feed while RiverWomp cannot read the list', async () => {
    await lab.sync();
    const added = lab.addFeed('https://added.example/feed');
    river().publish(added, 'of an unknown feed');
    offerUnnamed(blog, added);
    river().error = 'The list could not be read';
    await lab.sync();
    assert.equal(lab.state().riverWomp?.problem, 'unavailable');
    river().onRequest = () => {};
    river().feeds.push(blog, added);
    river().error = null;
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['of an unknown feed']);
  });

  it('gives the same result after a crash at any request', async () => {
    river().pageSize = 2;
    publish('a', 'b', 'c', 'd', 'e');
    // The list is not one of RiverWomp's requests: the feeds are the first, then come 3 pages.
    for (let survived = 0; survived < 3; survived++) {
      await new Promise<void>((resolve) => {
        let left = survived;
        river().onRequest = () => {
          if (left-- > 0) return;
          resolve();
          return new Promise(() => {});
        };
        void lab.sync();
      });
      lab.crash();
    }
    river().onRequest = () => {};
    await lab.sync();
    assert.deepEqual(lab.guids('unread').sort(), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(new Set(lab.posts('all').map(({ id }) => id)).size, 5);
  });

  it('starts from the beginning when its cursor is too old, and keeps what was done', async () => {
    const [, gone] = publish('kept', 'gone');
    await lab.sync();
    lab.read('kept', 'gone');
    river().remove(gone!);
    river().forgetChanges();
    publish('new');
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['new']);
    // Only the one that RiverWomp no longer offers goes with time.
    lab.pass({ days: 31 });
    await lab.sync();
    assert.deepEqual(lab.guids('all').sort(), ['kept', 'new']);
  });

  it('never runs twice at once for one person', async () => {
    publish('one');
    let requests = 0;
    river().onRequest = () => void requests++;
    await Promise.all([lab.sync(), lab.sync(), lab.sync()]);
    assert.equal(requests, 2);
  });

  it('does not store posts for a list that was unlinked meanwhile', async () => {
    publish('one');
    river().onRequest = (path) => {
      if (path.includes('/posts')) lab.store.setups.unlinkList(ADA);
    };
    await lab.sync();
    assert.deepEqual(lab.guids('all'), []);
  });

  it('does nothing for someone without a river', async () => {
    lab.store.setups.unlinkList(ADA);
    lab.store.setups.linkList(ADA, 'list');
    river().onRequest = () => assert.fail('RiverWomp was asked');
    await lab.sync();
    assert.equal(lab.state().triedAt, undefined);
  });

  it('keeps read posts read when the person links the list again with a new river', async () => {
    publish('one', 'two');
    await lab.sync();
    lab.read('one');
    lab.store.setups.unlinkList(ADA);
    lab.store.setups.linkList(ADA, 'list');
    lab.followLongAgo('other');
    await lab.sync();
    assert.equal(lab.state().riverWomp?.problem, 'no-such-river');
    lab.followLongAgo('river');
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['two']);
    assert.deepEqual(lab.guids('all').length, 2);
  });
});

describe('a feed that is new to the person', () => {
  it('has only the posts of the last three days unread', async () => {
    river().publish(blog, 'last week', daysAgo(7));
    river().publish(blog, 'yesterday', daysAgo(1));
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['yesterday']);
    assert.deepEqual(lab.guids('all'), ['yesterday', 'last week']);
  });

  it('has every later post unread, whatever date the feed gives it', async () => {
    publish('first');
    await lab.sync();
    lab.pass({ days: 2 });
    river().publish(blog, 'back-dated', daysAgo(20));
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['first', 'back-dated']);
  });

  it('has a number before RiverWomp knows it, and keeps it', async () => {
    lab.changeList({ feeds: [...lab.list.feeds, listFeed('https://new.example/')] });
    await lab.sync();
    const added = () => lab.subscriptions().feeds.find(({ url }) => url === 'https://new.example/');
    const id = added()!.id;
    assert.equal(added()?.riverFeedId, null);
    river().publish(river().addFeed('https://new.example/'), 'hello');
    await lab.sync();
    assert.deepEqual(lab.guids('unread', { kind: 'feed', feedId: id }), ['hello']);
  });
});

describe('a read post', () => {
  beforeEach(async () => {
    publish('one');
    await lab.sync();
    lab.read('one');
  });

  it('stays read when its feed moves, before and after the list names the new address', async () => {
    const { id } = lab.subscriptions().feeds[0]!;
    river().moveFeed(blog, 'https://new.example/feed');
    publish('two');
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['two']);
    lab.changeList({ feeds: [listFeed('https://new.example/feed')] });
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['two']);
    assert.deepEqual(
      lab.subscriptions().feeds.map((feed) => feed.id),
      [id],
    );
  });

  it('stays read when RiverWomp deletes it and meets it again under a new id', async () => {
    const id = lab.idOf('one');
    river().meetAgain(river().postsOf(blog)[0]!);
    await lab.sync();
    assert.deepEqual([lab.guids('unread'), lab.idOf('one')], [[], id]);
  });

  it('stays gone when RiverWomp meets it again after ReaderWomp deleted it', async () => {
    const post = river().postsOf(blog)[0]!;
    river().remove(post);
    lab.pass({ days: 31 });
    await lab.sync();
    assert.deepEqual(lab.guids('all'), []);
    river().meetAgain(post);
    await lab.sync();
    assert.deepEqual(lab.guids('all'), []);
  });

  it('stays read when its feed turns out to be another one that is in the list too', async () => {
    const other = lab.addFeed('https://other.example/feed');
    river().publish(other, 'one');
    river().publish(other, 'only there');
    await lab.sync();
    const [first, second] = lab.subscriptions().feeds.map(({ id }) => id);
    river().dropFeed(other);
    blog.formerUrls.push(other.url);
    await lab.sync();
    assert.deepEqual(
      lab.subscriptions().feeds.map(({ id }) => id),
      [Math.min(first!, second!)],
    );
    assert.deepEqual(lab.guids('all').sort(), ['one', 'only there']);
    assert.deepEqual(lab.guids('unread'), ['only there']);
  });

  it('stays read and starred when only its copy in the feed that goes was', async () => {
    const other = lab.addFeed('https://other.example/feed');
    for (const feed of [blog, other]) river().publish(feed, 'two');
    await lab.sync();
    const newest = lab.subscriptions().feeds.reduce((a, b) => (a.id > b.id ? a : b));
    const [copy] = lab.posts('all', { kind: 'feed', feedId: newest.id });
    lab.store.posts.setRead(ADA, [copy!.id], true, lab.now);
    lab.store.posts.setStarred(ADA, [copy!.id], true, lab.now);
    river().dropFeed(other);
    blog.formerUrls.push(other.url);
    await lab.sync();
    assert.deepEqual([lab.guids('unread'), lab.guids('starred')], [[], ['two']]);
  });
});

describe('the cleanup', () => {
  /** Each lacks one thing that a post needs to be deleted. */
  const reasonsToStay: Record<string, () => void> = {
    'it is unread': () => {
      lab.pass({ days: 60 });
    },
    'it is starred': () => {
      lab.read('post');
      lab.star('post');
      lab.pass({ days: 60 });
    },
    'it was read less than 30 days ago': () => {
      lab.pass({ days: 60 });
      lab.read('post');
      lab.pass({ days: 29 });
    },
    'it came less than 30 days ago': () => {
      lab.read('post');
      lab.pass({ days: 29 });
    },
  };
  for (const [reason, live] of Object.entries(reasonsToStay)) {
    it(`leaves a post that RiverWomp dropped when ${reason}`, async () => {
      const [post] = publish('post');
      await lab.sync();
      river().remove(post!);
      live();
      await lab.sync();
      assert.equal(lab.posts('all').length, 1);
    });
  }

  it('leaves a post that RiverWomp still offers', async () => {
    publish('post');
    await lab.sync();
    lab.read('post');
    lab.pass({ days: 60 });
    await lab.sync();
    assert.deepEqual(lab.guids('all'), ['post']);
    river().remove(river().postsOf(blog)[0]!);
    await lab.sync();
    assert.deepEqual(lab.guids('all'), []);
  });

  it('counts from the first time a post was read, and again after it was unread', async () => {
    const [post] = publish('post');
    await lab.sync();
    river().remove(post!);
    lab.read('post');
    lab.pass({ days: 20 });
    lab.read('post');
    lab.store.posts.setRead(ADA, [lab.idOf('post')], false, lab.now);
    lab.read('post');
    lab.pass({ days: 20 });
    await lab.sync();
    assert.deepEqual(lab.guids('all'), ['post']);
    lab.read('post');
    lab.pass({ days: 11 });
    await lab.sync();
    assert.deepEqual(lab.guids('all'), []);
  });
});

describe('a feed that leaves the list', () => {
  const leave = () => {
    lab.changeList({ feeds: [] });
    river().dropFeed(blog);
  };
  const comeBack = () => {
    lab.changeList({ feeds: [listFeed(blog.url)] });
    river().returnFeed(blog);
  };

  beforeEach(async () => {
    publish('read', 'starred', 'unread');
    await lab.sync();
    lab.read('read');
    lab.star('starred');
    leave();
    await lab.sync();
  });

  it('takes its posts along, but for the starred ones', () => {
    assert.deepEqual([lab.guids('all'), lab.guids('unread')], [[], []]);
    assert.deepEqual(lab.guids('starred'), ['starred']);
    assert.deepEqual(lab.store.posts.ids(ADA, { view: 'unread', scope: EVERYTHING }), []);
    assert.deepEqual(lab.subscriptions(), { feeds: [], folders: [], unread: 0 });
    const { feedId } = lab.posts('starred')[0]!;
    assert.equal(lab.store.posts.feed(ADA, feedId)?.title, `Title of ${blog.url}`);
  });

  it('has everything as it was when it comes back within 30 days', async () => {
    lab.pass({ days: 29 });
    await lab.sync();
    comeBack();
    await lab.sync();
    assert.deepEqual(lab.guids('all').sort(), ['read', 'starred', 'unread']);
    assert.deepEqual(lab.guids('unread').sort(), ['starred', 'unread']);
  });

  it('loses its unread posts after 30 days, and brings back no read one as unread', async () => {
    lab.pass({ days: 31 });
    await lab.sync();
    assert.deepEqual(lab.guids('starred'), ['starred']);
    comeBack();
    const again = river().publish(blog, 'new', daysAgo(1));
    await lab.sync();
    assert.ok(again.id);
    // What RiverWomp still offers from before is old now, as for any feed that is new.
    assert.deepEqual(lab.guids('unread').sort(), ['new', 'starred']);
    assert.deepEqual(lab.guids('all').sort(), ['new', 'starred', 'unread']);
  });

  it('loses no post that came between two readings of the list', async () => {
    comeBack();
    await lab.sync();
    // OpmlWomp has lost the feed, and RiverWomp has not noticed.
    lab.changeList({ feeds: [] });
    publish('between');
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), []);
    lab.changeList({ feeds: [listFeed(blog.url)] });
    await lab.sync();
    assert.ok(lab.guids('unread').includes('between'));
  });
});

describe('while a womp is away', () => {
  beforeEach(async () => {
    publish('one');
    await lab.sync();
  });

  it('keeps what is there, says which one fails since when, and goes on when it is back', async () => {
    river().failure = 503;
    const since = lab.now;
    await lab.sync();
    lab.pass({ minutes: 5 });
    await lab.sync();
    assert.deepEqual(lab.state().riverWomp, { problem: 'unavailable', since });
    assert.equal(lab.state().opmlWomp, undefined);
    assert.deepEqual(lab.guids('unread'), ['one']);
    publish('two');
    river().failure = undefined;
    await lab.sync();
    assert.equal(lab.state().riverWomp, undefined);
    assert.equal(lab.guids('unread').length, 2);
  });

  it('gets posts from RiverWomp while OpmlWomp is away, and the other way around', async () => {
    lab.opmlWomp.failure = new Response('', { status: 502 });
    publish('two');
    await lab.sync();
    assert.equal(lab.state().opmlWomp?.problem, 'unavailable');
    assert.equal(lab.guids('unread').length, 2);
    lab.opmlWomp.failure = undefined;
    river().failure = 502;
    lab.changeList({
      folders: [{ id: 'f', title: 'News' }],
      feeds: [listFeed(blog.url, 'f')],
    });
    await lab.sync();
    assert.equal(lab.guids('unread', { kind: 'folder', title: 'News' }).length, 2);
  });

  it('keeps the feeds when the list is gone from OpmlWomp', async () => {
    lab.opmlWomp.lists.ada = [];
    await lab.sync();
    assert.equal(lab.state().opmlWomp?.problem, 'no-such-list');
    assert.deepEqual(lab.guids('unread'), ['one']);
  });

  it('tells a list that RiverWomp cannot read from an empty one', async () => {
    lab.changeList({ feeds: [] });
    const shared = river().addFeed('https://shared.example/', {
      folder: 'Friends',
      from: 'https://list.example/',
    });
    river().publish(shared, 'theirs');
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['theirs']);
    const feeds = river().feeds.splice(0);
    river().error = 'The list could not be read';
    await lab.sync();
    river().checkedAt = null;
    river().error = null;
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), ['theirs']);
    river().checkedAt = lab.now.toISOString();
    await lab.sync();
    assert.deepEqual(lab.guids('unread'), []);
    assert.equal(feeds.length, 2);
  });

  it('says when the connection has ended, or was never allowed', async () => {
    river().refusal = 'invalid_grant';
    await lab.sync();
    assert.equal(lab.state().riverWomp?.problem, 'disconnected');
    river().refusal = 'invalid_scope';
    await lab.sync();
    assert.equal(lab.state().riverWomp?.problem, 'not-allowed');
  });
});

describe('the schedule', () => {
  let requests: number;
  const asked = async () => {
    requests = 0;
    await lab.syncs.syncDue();
    return requests > 0;
  };

  beforeEach(async () => {
    river().onRequest = () => void requests++;
    assert.equal(await asked(), true);
  });

  it('syncs everyone every five minutes, also while a womp is away', async () => {
    assert.equal(await asked(), false);
    river().failure = 503;
    for (let tries = 0; tries < 3; tries++) {
      lab.pass({ minutes: 5 });
      assert.equal(await asked(), true);
    }
  });

  it('syncs much more often while the first posts of a list are on their way', async () => {
    lab.store.setups.keepRiver(ADA, { id: 'river', isOurs: true }, lab.now);
    lab.pass({ minutes: 1 });
    assert.equal(await asked(), true);
    lab.pass({ minutes: 1 });
    assert.equal(await asked(), true);
    lab.pass({ minutes: 9 });
    assert.equal(await asked(), true);
    lab.pass({ minutes: 1 });
    assert.equal(await asked(), false);
  });

  it('does not wait with another list or river', async () => {
    lab.followLongAgo('other');
    assert.equal(await asked(), true);
    assert.equal(await asked(), false);
  });

  it('asks less often with a connection that is refused, until the person connects again', async () => {
    river().refusal = 'invalid_grant';
    lab.pass({ minutes: 5 });
    assert.equal(await asked(), true);
    lab.pass({ minutes: 30 });
    assert.equal(await asked(), false);
    lab.pass({ minutes: 30 });
    assert.equal(await asked(), true);
    river().refusal = undefined;
    lab.pass({ minutes: 1 });
    lab.connect();
    lab.pass({ minutes: 5 });
    assert.equal(await asked(), true);
  });
});
