import { headerSignIn } from '@wompland/oidc-client/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import type { ParsedItem } from '../src/types.ts';
import { ago, setup } from './support/http-app.ts';
import { ada, draft } from './support/private-river.ts';
import { RiverReader } from './support/river-reader.ts';

const LIST = 'https://lists.example/list.opml';
const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';
const C = 'https://c.example/feed.xml';

let store: Store;
let reader: RiverReader;
let riverId: string;

beforeEach(() => {
  store = openStore(':memory:');
  riverId = store.rivers.create(ada, draft('mine', LIST, true)).id;
  store.lists.sync([LIST], ago(1));
  reader = new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId);
});

const listFeeds = (...urls: string[]) => listFeedsOf(LIST, ...urls);
const listFeedsOf = (list: string, ...urls: string[]) => {
  const outlines = urls.map((xmlUrl) => ({ xmlUrl, title: xmlUrl }));
  const entries = outlines.map((outline) => ({ kind: 'feed' as const, outline }));
  store.lists.recordFetched(list, { head: {}, outlines, entries }, ago(0));
};
const item = (guid: string, more: Partial<ParsedItem> = {}): ParsedItem => ({
  guid,
  title: guid,
  pubDate: ago(1),
  ...more,
});
const serve = (feedUrl: string, items: ParsedItem[], now = ago(0)) =>
  store.feeds.recordFetched(
    feedUrl,
    { items },
    { now, nextCheckAt: now, oldestAllowed: ago(24 * 30) },
  );
const sweep = ({ itemsBefore = ago(24 * 30), removalsBefore = ago(24 * 30) }) =>
  store.sweep({
    now: ago(0),
    itemsBefore,
    feedsBefore: ago(24 * 30),
    tombstonesBefore: ago(24 * 365),
    removalsBefore,
  });
const move = (from: string, to: string, items: ParsedItem[]) => {
  const target = store.feedAliases.move(from, to, new Set(items.map(({ guid }) => guid)));
  serve(target, items);
};

describe('the posts of a river', () => {
  it('have everything a reader shows, as plain text and sanitized content', async () => {
    listFeeds(A);
    const enclosure = { url: 'https://a.example/1.mp3', type: 'audio/mpeg', length: 9 };
    const post = { title: 'R&amp;D &lt;b&gt;', author: 'Ada', link: 'https://a.example/1' };
    const description = '<p>Text &amp; more</p>';
    serve(A, [
      item('full', { ...post, description, enclosure }),
      { guid: 'bare', pubDate: ago(2) },
    ]);
    const { posts, removed } = await reader.readPage();
    const [{ id: feedId } = { id: 0 }] = (await reader.feeds()).feeds;
    expect(removed).toEqual([]);
    expect(posts).toEqual([
      {
        id: expect.any(Number),
        feedId,
        guid: 'full',
        title: 'R&D <b>',
        author: 'Ada',
        link: 'https://a.example/1',
        contentHtml: description,
        enclosure,
        publishedAt: expect.stringMatching(/Z$/),
        receivedAt: expect.stringMatching(/Z$/),
        updatedAt: expect.stringMatching(/Z$/),
      },
      expect.objectContaining({
        guid: 'bare',
        title: null,
        author: null,
        link: null,
        contentHtml: '',
        enclosure: null,
      }),
    ]);
  });

  it('come once, and again only when a reader would see the change', async () => {
    listFeeds(A);
    serve(A, [item('1'), item('2')]);
    expect(await reader.read()).toEqual(['1', '2']);
    serve(A, [item('1'), item('2')]);
    expect(await reader.read()).toEqual([]);
    serve(A, [item('1', { title: 'edited' }), item('2')]);
    expect(await reader.read()).toEqual(['1']);
    // The markdown is another way to write the same content.
    serve(A, [item('1', { title: 'edited', description: 'x' }), item('2')]);
    await reader.read();
    serve(A, [item('1', { title: 'edited', description: 'x', markdowntext: 'x' }), item('2')]);
    expect(await reader.read()).toEqual([]);
  });

  it('come again when an author is filled in, which is no update in RiverWomp itself', async () => {
    listFeeds(A);
    serve(A, [item('1'), item('2')], ago(5));
    await reader.read();
    expect(serve(A, [item('1', { author: 'Ada' }), item('2')])).toBe(0);
    expect(await reader.read()).toEqual(['1']);
    expect([...reader.posts.values()].map(({ author }) => author)).toEqual(['Ada', null]);
  });

  it('have the full text, which RiverWomp itself does not show', async () => {
    listFeeds(A);
    const short = { description: 'All of […]', pubDate: ago(6) };
    serve(A, [item('1', short), item('2', short)], ago(5));
    await reader.read();
    const shown = () =>
      JSON.stringify([
        store.items.riverRows(LIST, 9),
        store.items.forRiver(LIST, 9),
        store.feeds.get(A)?.whenUpdated,
        store.items.forFeed(A, 9),
      ]);
    const before = shown();

    expect(serve(A, [item('1', { ...short, content: '<p>All of it</p>' }), item('2', short)])).toBe(
      0,
    );
    expect(await reader.read()).toEqual(['1']);
    expect([...reader.posts.values()].map(({ contentHtml }) => contentHtml)).toEqual([
      '<p>All of it</p>',
      'All of […]',
    ]);
    // The feed corrects a word further on than the description goes.
    serve(A, [item('1', { ...short, content: '<p>All of this</p>' }), item('2', short)]);
    expect(await reader.read()).toEqual(['1']);
    expect(shown()).toBe(before);
  });

  it('keep their full text when only the title or the description changes', async () => {
    listFeeds(A);
    const content = '<p>All of it</p>';
    serve(A, [item('1', { description: 'Short', content })]);
    for (const change of [{ title: 'edited' }, { description: 'Shorter' }]) {
      serve(A, [item('1', { description: 'Short', content, ...change })]);
      expect(await reader.read()).toEqual(['1']);
      expect([...reader.posts.values()]).toMatchObject([{ contentHtml: content }]);
    }
    serve(A, [item('1', { description: 'Short' })]);
    await reader.read();
    expect([...reader.posts.values()]).toMatchObject([{ contentHtml: 'Short' }]);
  });

  it('come in pages of the size that was asked for, or smaller when they are large', async () => {
    listFeeds(A);
    const large = `<p>${'x'.repeat(120_000)}</p>`;
    serve(
      A,
      Array.from({ length: 60 }, (_, n) => item(`g${n}`, { description: large })),
    );
    expect((await reader.readPage(3)).posts).toHaveLength(3);
    const page = await reader.readPage(500);
    expect(page.more).toBe(true);
    expect(page.posts.length).toBeLessThan(40);
    await reader.read(500);
    expect(reader.posts.size).toBe(60);
  });

  it('of a feed that is new to the list come although they are old, and only its', async () => {
    listFeeds(A);
    store.lists.sync([LIST, 'https://other.example/'], ago(1));
    listFeedsOf('https://other.example/', B);
    serve(B, [item('b1'), item('b2'), item('b3')]);
    serve(A, [item('a1')]);
    expect(await reader.read()).toEqual(['a1']);
    listFeeds(B, A);
    await reader.readPage(1);
    serve(B, [item('b1'), item('b2'), item('b3', { title: 'edited' }), item('b4')]);
    expect(await reader.read(1)).toEqual(['b2', 'b3', 'b4']);
    listFeeds(A);
    listFeeds(A, B);
    expect((await reader.read()).toSorted()).toEqual(['b1', 'b2', 'b3', 'b4']);
  });

  it('stay the same ones when their feed moves', async () => {
    listFeeds(A);
    serve(A, [item('1'), item('old')]);
    await reader.read();
    const before = await reader.feeds();
    const [first] = [...reader.posts.keys()];
    move(A, B, [item('1'), item('2')]);
    const { feeds } = await reader.feeds();
    expect(feeds).toMatchObject([{ id: before.feeds[0]?.id, url: B, formerUrls: [A] }]);
    expect(await reader.read()).toEqual(['2']);
    expect(reader.guids).toEqual(['1', '2']);
    expect(reader.posts.has(first!)).toBe(true);
  });

  it('are those of one feed when a feed moves to another one', async () => {
    listFeeds(A, C);
    serve(A, [item('both'), item('only a')]);
    store.lists.sync([LIST, 'https://other.example/'], ago(1));
    listFeedsOf('https://other.example/', B);
    serve(B, [item('both'), item('only b')]);
    await reader.read();
    move(A, B, [item('both'), item('only a'), item('only b')]);
    const { feeds } = await reader.feeds();
    await reader.read(1);
    expect(reader.guids).toEqual(['both', 'only a', 'only b']);
    const feedId = feeds.find(({ url }) => url === B)?.id;
    expect(new Set([...reader.posts.values()].map((post) => post.feedId))).toEqual(
      new Set([feedId]),
    );
  });
});

describe('posts that RiverWomp no longer keeps', () => {
  it('are told of, those of the river’s feeds alone', async () => {
    listFeeds(A, B);
    serve(A, [item('old', { pubDate: ago(100) }), item('new')]);
    serve(B, [item('b', { pubDate: ago(100) })]);
    await reader.read();
    listFeeds(A);
    const old = [...reader.posts.values()].find(({ guid }) => guid === 'old');
    sweep({ itemsBefore: ago(50) });
    expect((await reader.readPage()).removed).toEqual([old?.id]);
    expect((await reader.readPage()).removed).toEqual([]);
    expect(
      await new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId).readPage(),
    ).toMatchObject({ removed: [] });
  });

  it('are told of when they went while their feed was not on the list', async () => {
    listFeeds(A, B);
    serve(A, [item('old', { pubDate: ago(100) }), item('new')]);
    await reader.read();
    listFeeds(B);
    await reader.read();
    sweep({ itemsBefore: ago(50) });
    await reader.read();
    listFeeds(A, B);
    await reader.read();
    expect(reader.guids).toEqual(['new']);
  });

  it('are told of when one goes between two pages of the first reading', async () => {
    listFeeds(A);
    serve(A, [item('1', { pubDate: ago(100) }), item('2'), item('3')]);
    await reader.readPage(1);
    sweep({ itemsBefore: ago(50) });
    await reader.read(1);
    expect(reader.guids).toEqual(['2', '3']);
  });

  it('make a cursor too old once they are forgotten', async () => {
    listFeeds(A);
    serve(A, [item('1', { pubDate: ago(100) }), item('2')]);
    await reader.read();
    const { cursor } = reader;
    sweep({ itemsBefore: ago(50) });
    await reader.read();
    sweep({ removalsBefore: ago(-1) });
    expect((await reader.ask(`/posts?after=${reader.cursor}`)).status).toBe(200);
    const late = await reader.ask(`/posts?after=${cursor}`);
    expect(late.status).toBe(410);
    expect(await late.json()).toMatchObject({ error: 'cursor-too-old' });

    const again = new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId);
    serve(A, [item('2'), item('3')]);
    expect(await again.read(1)).toEqual(['2', '3']);
  });
});

describe('a cursor', () => {
  it('is too old when the river has another list, also one that was read before', async () => {
    const other = 'https://other.example/';
    listFeeds(A);
    serve(A, [item('1')]);
    await reader.read();
    const river = store.rivers.getOwned(ada, riverId);
    store.rivers.update(ada, riverId, { ...river, opmlUrl: other });
    expect((await reader.ask(`/posts?after=${reader.cursor}`)).status).toBe(410);
  });

  it.each(['', 'nonsense', '1.2.3.4.5'])(
    'that RiverWomp did not give out is refused: "%s"',
    async (after) => {
      expect((await reader.ask(`/posts?after=${after}`)).status).toBe(410);
    },
  );

  it('from after a backup that was put back is too old', async () => {
    listFeeds(A);
    serve(A, [item('1')]);
    await reader.read();
    const ahead = reader.cursor!.replace(/\d+$/, (n) => String(Number(n) + 1));
    expect((await reader.ask(`/posts?after=${ahead}`)).status).toBe(410);
  });

  it.each(['0', '501', 'x', '1.5'])('comes with a limit from 1 to 500, not %s', async (limit) => {
    expect((await reader.ask(`/posts?limit=${limit}`)).status).toBe(400);
  });
});

it('is all there however things change while a womp reads', { timeout: 30_000 }, async () => {
  for (let seed = 1; seed <= 25; seed++) {
    store = openStore(':memory:');
    riverId = store.rivers.create(ada, draft('mine', LIST, true)).id;
    store.lists.sync([LIST], ago(1));
    reader = new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId);
    const below = randomNumbers(seed);
    const urls = Array.from({ length: 6 }, (_, n) => `https://f${n}.example/feed`);
    const served = new Map<string, ParsedItem[]>(urls.map((url) => [url, []]));
    const ways: (() => unknown)[] = [
      () => listFeeds(...urls.filter(() => below(3) > 0)),
      () => {
        const url = urls[below(6)]!;
        const items = served.get(url)!;
        items.unshift(item(`${below(40)}`, { title: `t${below(9)}`, pubDate: ago(below(100)) }));
        served.set(url, [...new Map(items.map((i) => [i.guid, i])).values()].slice(0, 12));
        if (store.feeds.get(url)) serve(url, served.get(url)!);
      },
      () => sweep({ itemsBefore: ago(60 + below(40)) }),
      () => {
        const [from, to] = [urls[below(6)]!, urls[below(6)]!];
        const isKnown = store.feeds.get(from) && store.feedAliases.canonical(from) === from;
        if (isKnown && from !== to) move(from, to, served.get(to)!);
      },
    ];
    listFeeds(...urls);
    for (let step = 0; step < 300; step++) {
      ways[below(ways.length)]!();
      if (below(4) === 0) await reader.readPage(1 + below(4));
    }
    await reader.read(3);

    const { feeds } = await reader.feeds();
    const ids = new Set(feeds.map(({ id }) => id));
    // A feed that left the list is not told of as removed posts.
    const has = [...reader.posts.values()].filter(({ feedId }) => ids.has(feedId));
    const fresh = new RiverReader(setup({ store, signIn: headerSignIn }).app, riverId);
    await fresh.read();
    const byId = (posts: Iterable<{ id: number; updatedAt: string }>) =>
      [...posts].map((post) => ({ ...post, updatedAt: '' })).sort((a, b) => a.id - b.id);
    expect(byId(has), `seed ${seed}`).toEqual(byId(fresh.posts.values()));
    const stored = feeds.flatMap(({ url }) => store.items.forFeed(url, 1000));
    expect(fresh.posts.size).toBe(stored.length);
  }
});

/** Whole numbers from 0 to below a limit, the same ones for the same seed. */
function randomNumbers(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
}
