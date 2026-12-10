import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixture, stubContext } from '../testing.ts';
import { discoverFeedTransformer } from './discover-feed.ts';

async function discover(url: string, pages: Parameters<typeof stubContext>[0]): Promise<unknown> {
  const input = { format: 'url', list: false, data: url } as never;
  const outputs = await discoverFeedTransformer.run({ in: input }, {}, stubContext(pages));
  return outputs.out?.data;
}

describe('discover-feed transformer', () => {
  it('finds an RSS alternate link and resolves its relative href', async () => {
    assert.deepEqual(
      await discover('https://alice.example/', {
        'https://alice.example/': fixture('site-rss.html'),
      }),
      {
        title: "Alice's Blog",
        feedUrl: 'https://alice.example/feed.xml',
        siteUrl: 'https://alice.example/',
      },
    );
  });

  it('finds an Atom alternate link with any case and extra rel values', async () => {
    assert.deepEqual(
      await discover('https://bob.example/blog/', {
        'https://bob.example/blog/': fixture('site-atom.html'),
      }),
      {
        title: "Bob's feed",
        feedUrl: 'https://bob.example/blog/feeds/all.atom',
        siteUrl: 'https://bob.example/blog/',
      },
    );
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
