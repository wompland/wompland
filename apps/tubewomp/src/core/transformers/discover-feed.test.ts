import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixture, stubContext } from '../testing.ts';
import { discoverFeedTransformer } from './discover-feed.ts';
import { findPageFeed } from './feed-link.ts';
import type { DiscoveredFeeds } from './transformer.ts';

async function discover(url: string, pages: Parameters<typeof stubContext>[0]): Promise<unknown> {
  const input = { format: 'url', list: false, data: url } as never;
  const outputs = await discoverFeedTransformer.run({ in: input }, {}, stubContext(pages));
  return outputs.out?.data;
}

const alice = { 'https://alice.example/': fixture('site-rss.html') };
const bob = { 'https://bob.example/blog/': fixture('site-atom.html') };

describe('discover-feed transformer', () => {
  it('finds an RSS alternate link, resolves its relative href and uses the channel title', async () => {
    const pages = { ...alice, 'https://alice.example/feed.xml': fixture('alice-feed.xml') };
    assert.deepEqual(await discover('https://alice.example/', pages), {
      title: 'Alice Writes',
      feedUrl: 'https://alice.example/feed.xml',
      siteUrl: 'https://alice.example/',
    });
  });

  it('finds an Atom alternate link with any case and extra rel values, and uses the feed title', async () => {
    const pages = { ...bob, 'https://bob.example/blog/feeds/all.atom': fixture('bob-feed.atom') };
    assert.deepEqual(await discover('https://bob.example/blog/', pages), {
      title: 'Bob & Friends',
      feedUrl: 'https://bob.example/blog/feeds/all.atom',
      siteUrl: 'https://bob.example/blog/',
    });
  });

  it("falls back to the link's title when the feed cannot be fetched", async () => {
    const subscription = (await discover('https://bob.example/blog/', bob)) as { title: string };
    assert.equal(subscription.title, "Bob's feed");
  });

  it('falls back to the page title when the feed is not a feed and the link has no title', async () => {
    const page =
      '<title> Carol </title><link rel="alternate" type="application/rss+xml" href="/rss">';
    const pages = {
      'https://carol.example/': page,
      'https://carol.example/rss': '<html>oops</html>',
    };
    const subscription = (await discover('https://carol.example/', pages)) as { title: string };
    assert.equal(subscription.title, 'Carol');
  });

  it('resolves against the page it was redirected to', async () => {
    const pages = {
      'http://alice.example/': {
        body: fixture('site-rss.html'),
        finalUrl: 'https://www.alice.example/',
      },
    };
    const subscription = (await discover('http://alice.example/', pages)) as { feedUrl: string };
    assert.equal(subscription.feedUrl, 'https://www.alice.example/feed.xml');
  });

  it('looks on the front page when the page names no feed', async () => {
    const pages = {
      ...alice,
      'https://alice.example/now': '<title>Now</title>',
      'https://alice.example/feed.xml': fixture('alice-feed.xml'),
    };
    assert.deepEqual(await discover('https://alice.example/now', pages), {
      title: 'Alice Writes',
      feedUrl: 'https://alice.example/feed.xml',
      siteUrl: 'https://alice.example/',
    });
  });

  it('tries the usual feed addresses when no page names a feed', async () => {
    const pages = {
      'https://alice.example/now': '<title>Now</title>',
      'https://alice.example/': '<title>Alice</title>',
      'https://alice.example/rss.xml': '<html><title>Not a feed</title></html>',
      'https://alice.example/index.xml': fixture('alice-feed.xml'),
    };
    assert.deepEqual(await discover('https://alice.example/now', pages), {
      title: 'Alice Writes',
      feedUrl: 'https://alice.example/index.xml',
      siteUrl: 'https://alice.example/',
    });
  });

  describe('when the feed redirects', () => {
    const body = fixture('alice-feed.xml');
    const redirect = (finalUrl: string, redirectStatus: number) => ({
      body,
      finalUrl,
      redirectStatus,
    });
    const feedUrlWith = async (pages: Parameters<typeof stubContext>[0]) => {
      const subscription = await discover('https://alice.example/', { ...alice, ...pages });
      return (subscription as { feedUrl: string }).feedUrl;
    };

    it('gives the address it moved to for good', async () => {
      const pages = {
        'https://alice.example/feed.xml': redirect('https://new.example/rss', 301),
        'https://new.example/rss': body,
      };
      assert.equal(await feedUrlWith(pages), 'https://new.example/rss');
    });

    it('keeps the address when the redirect is temporary', async () => {
      const pages = { 'https://alice.example/feed.xml': redirect('https://cdn.example/rss', 302) };
      assert.equal(await feedUrlWith(pages), 'https://alice.example/feed.xml');
    });

    it('stops at the first temporary redirect after a permanent one', async () => {
      const start = redirect('https://cdn.example/rss', 308);
      const context = stubContext({
        ...alice,
        'https://alice.example/feed.xml': start,
        'https://new.example/rss': redirect('https://cdn.example/rss', 302),
      });
      const { fetch: serve } = context;
      const fetch: typeof serve = (url, init) =>
        url === 'https://alice.example/feed.xml' && init?.redirect === 'manual'
          ? Promise.resolve(
              new Response(null, { status: 308, headers: { location: 'https://new.example/rss' } }),
            )
          : serve(url, init);
      const input = { in: { format: 'url', list: false, data: 'https://alice.example/' } } as never;
      const { out } = await discoverFeedTransformer.run(input, {}, { ...context, fetch });
      assert.equal((out?.data as { feedUrl: string }).feedUrl, 'https://new.example/rss');
    });
  });

  it('passes over a linked feed that is gone for another the site has', async () => {
    const pages = {
      ...alice,
      'https://alice.example/feed.xml': { body: 'Gone', status: 410 },
      'https://alice.example/rss.xml': fixture('alice-feed.xml'),
    };
    const subscription = (await discover('https://alice.example/', pages)) as { feedUrl: string };
    assert.equal(subscription.feedUrl, 'https://alice.example/rss.xml');
  });

  it('throws when the only feed is gone', async () => {
    const pages = { ...alice, 'https://alice.example/feed.xml': { body: 'Gone', status: 410 } };
    await assert.rejects(discover('https://alice.example/', pages), /No RSS or Atom feed found/);
  });

  it('throws when the site has no feed', async () => {
    await assert.rejects(
      discover('https://carol.example/', {
        'https://carol.example/': fixture('site-without-feed.html'),
      }),
      /No RSS or Atom feed found for https:\/\/carol.example\//,
    );
  });
});

describe('discover-feed memory', () => {
  const feed = { 'https://alice.example/feed.xml': fixture('alice-feed.xml') };
  const site = 'https://alice.example/';
  const input = { in: { format: 'url', list: false, data: site } } as never;

  function memory() {
    const answers = new Map<string, unknown>();
    const discoveredFeeds = {
      find: (url: string) => answers.get(url),
      save: (url: string, answer: unknown) => void answers.set(url, answer),
      isReportedBroken: () => false,
    } as DiscoveredFeeds;
    const visit = async (pages: Parameters<typeof stubContext>[0]) => {
      const context = stubContext(pages);
      const run = discoverFeedTransformer.run(input, {}, { ...context, discoveredFeeds });
      const result = await run.then(
        (outputs) => outputs.out?.data,
        (error: Error) => error.message,
      );
      return { result, requests: context.requested.length };
    };
    return visit;
  }

  it('asks the site only once for its feed', async () => {
    const visit = memory();
    const first = await visit({ ...alice, ...feed });
    assert.equal(first.requests, 2);
    assert.deepEqual(await visit({}), { result: first.result, requests: 0 });
  });

  it('remembers that a site has no feed', async () => {
    const visit = memory();
    const { result } = await visit({ [site]: '<title>Alice</title>' });
    assert.match(result as string, /No RSS or Atom feed found/);
    assert.deepEqual(await visit({}), { result, requests: 0 });
  });

  it('passes over a feed reported broken, but only while it cannot read it', async () => {
    const discoveredFeeds: DiscoveredFeeds = {
      find: () => undefined,
      save: () => undefined,
      isReportedBroken: (feedUrl) => feedUrl === 'https://alice.example/feed.xml',
    };
    const visit = (pages: Parameters<typeof stubContext>[0]) =>
      discoverFeedTransformer.run(input, {}, { ...stubContext(pages), discoveredFeeds });
    await assert.rejects(visit(alice), /No RSS or Atom feed found/);
    const { out } = await visit({ ...alice, ...feed });
    assert.equal((out?.data as { title: string }).title, 'Alice Writes');
  });

  it('does not remember a search that was stopped', async () => {
    const saved: unknown[] = [];
    const discoveredFeeds = {
      find: () => undefined,
      save: (_url: string, answer: unknown) => void saved.push(answer),
      isReportedBroken: () => false,
    } as DiscoveredFeeds;
    const stop = new AbortController();
    const { fetch: serve } = stubContext({ [site]: '<title>Alice</title>' });
    const fetch: typeof serve = (url) => {
      if (url !== site) stop.abort();
      return stop.signal.aborted ? Promise.reject(stop.signal.reason as Error) : serve(url);
    };
    const context = { fetch, signal: stop.signal, discoveredFeeds };
    await assert.rejects(discoverFeedTransformer.run(input, {}, context), { name: 'AbortError' });
    assert.deepEqual(saved, []);
  });

  it('tries again after a page or a feed that could not be read', async () => {
    const visit = memory();
    assert.match((await visit({})).result as string, /returned 404/);
    assert.equal((await visit(alice)).requests, 2);
    const { result } = await visit({ ...alice, ...feed });
    assert.equal((result as { title: string }).title, 'Alice Writes');
  });
});

describe('findPageFeed', () => {
  const url = 'https://a.example/blog/' as never;

  it('reads messy markup as a browser would', () => {
    const html = `<!-- <link rel=alternate type=application/rss+xml href=/commented> -->
      <script>"<link rel=alternate type=application/rss+xml href=/scripted>"</script>
      <svg><title>Icon</title></svg><TITLE>A &amp;\n B</TITLE><BASE HREF="/base/">
      <body><LINK REL="Alternate home" TYPE=" Application/RSS+XML " HREF="feed?a=1&amp;b=2" title=" Posts ">`;
    assert.deepEqual(findPageFeed({ url, html }), {
      link: { feedUrl: 'https://a.example/base/feed?a=1&b=2', title: 'Posts' },
      pageTitle: 'A & B',
    });
  });

  it('gives no link for a page without one, or whose link is not http', () => {
    const script = '<link rel="alternate" type="application/rss+xml" href="javascript:void(0)">';
    for (const html of ['', '<link rel="stylesheet" href="/a.css">', script]) {
      assert.deepEqual(findPageFeed({ url, html }), { link: undefined, pageTitle: '' });
    }
  });
});
