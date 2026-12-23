import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Url } from '@wompland/domain';

import { compareFeed, type Comparison } from '../src/comparison/compare.ts';
import { feedItems, NotAFeedError, type FeedItem } from '../src/comparison/feed-items.ts';
import { reportOf } from '../src/comparison/report.ts';
import type { HeldPost } from '../src/db/held-posts.ts';
import type { FollowedFeed } from '../src/posts.ts';
import { DAY_MS, HOUR_MS } from '../src/time.ts';

const NOW = new Date('2026-12-22T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

describe('the items of a feed', () => {
  const rss = (item: string) => `<rss><channel><item>${item}</item></channel></rss>`;
  const guidsOf = (body: string) =>
    feedItems(body, 'https://blog.example/feed/').map(({ guid }) => guid);

  const guids: Record<string, [body: string, guid: string | undefined]> = {
    'RSS with an id': [rss('<guid isPermaLink="false"> tag:1 </guid><link>/a</link>'), 'tag:1'],
    'RSS without an id': [
      rss("<link>../a?b=1&amp;c=it's</link>"),
      'https://blog.example/a?b=1&c=it%27s',
    ],
    'RSS with a numeric reference, which RiverWomp leaves': [
      rss('<guid>?p=1&#038;q</guid>'),
      '?p=1&#038;q',
    ],
    'RSS with neither': [rss('<description>Only words</description>'), undefined],
    RDF: ['<rdf:RDF><item rdf:about="urn:1"><link>/a</link></item></rdf:RDF>', 'urn:1'],
    Atom: [
      '<feed><entry><link rel="self" href="/s"/><link href="/a"/><content type="xhtml"><id>x</id></content></entry></feed>',
      'https://blog.example/a',
    ],
    'JSON Feed': ['{"items": [{"id": 7, "url": "/a"}]}', '7'],
    'an id that is too long': [
      rss(`<guid>${'x'.repeat(1025)}</guid>`),
      'sha256:c6d8e9905300876046729949cc95c2385221270d389176f7234fe7ac00c4e430',
    ],
  };
  for (const [format, [body, guid]] of Object.entries(guids)) {
    it(`are known as RiverWomp knows them: ${format}`, () => {
      assert.deepEqual(guidsOf(body), [guid]);
    });
  }

  it('come once for each guid', () => {
    const item = '<item><guid>1</guid></item>';
    assert.deepEqual(guidsOf(`<rss><channel>${item}${item}</channel></rss>`), ['1']);
  });

  for (const body of ['', 'Not found', '<html><body/></html>', '{"items": 1}', '{', '<rss']) {
    it(`are not in ${JSON.stringify(body)}`, () => {
      assert.throws(() => feedItems(body, 'https://blog.example/'), NotAFeedError);
    });
  }
});

const item = (guid: string | undefined, days: number, more: Partial<FeedItem> = {}): FeedItem => ({
  ...{ guid, link: undefined, title: guid, publishedAt: daysAgo(days) },
  ...more,
});

const post = (guid: string, days: number, more: Partial<HeldPost> = {}): HeldPost => ({
  ...{ guid, link: null, title: guid, publishedAt: daysAgo(days), isOffered: true },
  ...more,
});

function compare(items: FeedItem[], posts: HeldPost[], forgotten: string[] = []): Comparison {
  const syncedAt = new Date(NOW.getTime() - HOUR_MS);
  return compareFeed(items, { posts, forgotten: new Set(forgotten) }, { now: NOW, syncedAt });
}

describe('a post that is only in the feed', () => {
  const both = { items: [item('both', 10)], posts: [post('both', 10)] };
  const absent = (one: FeedItem, forgotten?: string[]) =>
    compare([one, ...both.items], both.posts, forgotten);

  it('is missing', () => {
    const { inBoth, missing, normal } = absent(item('lost', 2));
    assert.deepEqual([inBoth, missing.map(({ guid }) => guid), normal], [1, ['lost'], []]);
  });

  it('is missing when the syncs stopped before it came', () => {
    const moments = { now: NOW, syncedAt: daysAgo(10) };
    const nothingHeld = { posts: [], forgotten: new Set<string>() };
    const { missing } = compareFeed([item('a', 5)], nothingHeld, moments);
    assert.deepEqual(
      missing.map(({ guid }) => guid),
      ['a'],
    );
  });

  it('is missing too when it has no id and no link', () => {
    assert.equal(absent(item(undefined, 2)).missing.length, 1);
  });

  const normal = {
    'too-old': item('old', 31),
    new: item('new', 0.1),
    undated: item('undated', 0, { publishedAt: undefined }),
  } as const;
  for (const [reason, one] of Object.entries(normal)) {
    it(`is not missing when it is ${reason}`, () => {
      const result = absent(one);
      assert.deepEqual([result.missing, result.normal], [[], [reason]]);
    });
  }

  it('is not missing when it was read and deleted long after', () => {
    assert.deepEqual(absent(item('read', 2), ['read']).normal, ['forgotten']);
  });

  it('is not missing when RiverWomp does not read so many', () => {
    const items = Array.from({ length: 201 }, (_, n) => item(`${n}`, 1 + n / 100));
    const result = compare(
      items,
      items.slice(0, 200).map((one) => post(one.guid!, 2)),
    );
    assert.deepEqual([result.missing, result.normal], [[], ['too-many']]);
  });
});

describe('a post that is only in ReaderWomp', () => {
  const items = [item('newest', 1), item('oldest', 5)];
  const posts = [post('newest', 1), post('oldest', 5)];
  const held = (one: HeldPost) => compare(items, [...posts, one]);

  it('is extra when the feed has older ones', () => {
    assert.deepEqual(
      held(post('gone', 3)).extra.map(({ post, reason }) => [post.guid, reason]),
      [['gone', 'withdrawn']],
    );
  });

  it('is there twice when the feed has it under another id', () => {
    const link = 'https://blog.example/a' as Url;
    const { extra } = compare(
      [item('https', 3, { link }), ...items],
      [post('https', 3, { link }), post('http', 3, { link }), ...posts],
    );
    assert.deepEqual(
      extra.map(({ post, reason }) => [post.guid, reason]),
      [['http', 'twice']],
    );
  });

  it('has left the feed when that has only newer ones', () => {
    const { extra, normal } = held(post('scrolled off', 6));
    assert.deepEqual([extra, normal], [[], ['left-feed']]);
  });

  it('is kept when RiverWomp has dropped it', () => {
    const { extra, normal } = held(post('unread', 3, { isOffered: false }));
    assert.deepEqual([extra, normal], [[], ['kept']]);
  });

  it('is one without an id and a link in the feed when both have the same date', () => {
    const { inBoth, extra } = compare([item(undefined, 3)], [post('a'.repeat(64), 3)]);
    assert.deepEqual([inBoth, extra], [1, []]);
  });
});

describe('the report', () => {
  const feed: FollowedFeed = {
    ...{ id: 1, url: 'https://blog.example/feed?key=SECRET' as Url, title: 'A blog' },
    ...{ siteUrl: null, folders: [], error: null, listFeedId: 'a', riverFeedId: 1, unread: 0 },
  };
  const comparison = compare(
    [item('lost', 2, { title: 'A \u001b[31mred\nherring' }), item('oldest', 9)],
    [
      post('oldest', 9),
      post('gone', 3, { title: null, link: 'https://blog.example/gone?key=SECRET' as Url }),
    ],
  );

  it('names what is missing and extra, with the reason when there is one', () => {
    const error = 'Redirected to an unsupported location: gopher://x.example/?key=SECRET';
    const report = reportOf([
      { feed: { ...feed, error }, comparison, host: 'new.example' },
      { feed, unreadable: 'HTTP 503' },
    ]);
    assert.match(report, /1 of 2 feeds compared/);
    assert.match(
      report,
      /MISSING.*\n {2}A blog \(blog\.example\), which answers from new\.example\n/,
    );
    assert.match(report, /RiverWomp cannot read this feed now: Redirected/);
    assert.match(report, /2026-12-20 12:00 {2}A \[31mred herring\n/);
    assert.match(report, /EXTRA[^]*without a title at \/gone\n.*its author may have taken it away/);
    assert.match(report, /NOT COMPARED.*\n {2}A blog \(blog\.example\): HTTP 503/);
    assert.doesNotMatch(report, /SECRET/);
    assert.ok(!report.includes('\u001b'));
  });

  it('leaves the address out of the reason why a feed cannot be read', () => {
    const unreadable = 'Request cannot be made from https://me:SECRET@x.example/feed?key=SECRET';
    const report = reportOf([{ feed, unreadable }]);
    assert.match(report, /Request cannot be made from \(an address\)/);
    assert.doesNotMatch(report, /SECRET/);
  });

  it('does not take an address for the title of a feed', () => {
    const report = reportOf([{ feed: { ...feed, title: feed.url }, unreadable: 'HTTP 404' }]);
    assert.doesNotMatch(report, /SECRET/);
  });
});
