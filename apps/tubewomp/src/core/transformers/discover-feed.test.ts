import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixture, stubContext } from '../testing.ts';
import { discoverFeedTransformer } from './discover-feed.ts';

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

  it('throws when the page names no feed', async () => {
    await assert.rejects(
      discover('https://carol.example/', {
        'https://carol.example/': fixture('site-without-feed.html'),
      }),
      /No RSS or Atom feed link found at https:\/\/carol.example\//,
    );
  });
});
