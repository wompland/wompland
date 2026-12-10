import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PipeInvalidError } from './analyze.ts';
import { runPipe } from './engine.ts';
import { parseOpml } from './formats/opml.ts';
import { formats } from './formats/index.ts';
import type { Block } from './pipe.ts';
import { blogrollPipe, chain, publish, source, transform } from './pipe-fixtures.ts';
import { fixture, stubContext } from './testing.ts';

const blogrollPages = {
  'https://blogroll.example/': fixture('blogroll.html'),
  'https://alice.example/': fixture('site-rss.html'),
  'https://alice.example/feed.xml': fixture('alice-feed.xml'),
  'https://bob.example/blog/': fixture('site-atom.html'),
  'https://blogroll.example/people/carol/': fixture('site-without-feed.html'),
};

describe('runPipe', () => {
  it('runs the blogroll pipe to an OPML list of the discovered feeds', async () => {
    const results = await runPipe(blogrollPipe(), stubContext(blogrollPages));
    const published = results.pub;
    assert.equal(published?.status, 'succeeded');
    const value = published.outputs.in!;
    assert.equal(value.format, 'opml');
    const opml = parseOpml(formats.opml.serialize(value.data as never));
    assert.deepEqual(opml, {
      title: 'Blogroll',
      subscriptions: [
        {
          title: 'Alice Writes',
          feedUrl: 'https://alice.example/feed.xml',
          siteUrl: 'https://alice.example/',
        },
        {
          title: "Bob's feed",
          feedUrl: 'https://bob.example/blog/feeds/all.atom',
          siteUrl: 'https://bob.example/blog/',
        },
      ],
    });
  });

  it('records the map items it dropped as warnings', async () => {
    const results = await runPipe(blogrollPipe(), stubContext(blogrollPages));
    const feeds = results.feeds;
    assert.equal(feeds?.status, 'succeeded');
    assert.deepEqual(feeds.warnings, [
      'Item 3 dropped: No RSS or Atom feed link found at https://blogroll.example/people/carol/',
    ]);
  });

  it('fails the block that throws and skips everything downstream', async () => {
    const results = await runPipe(blogrollPipe(), stubContext({}));
    assert.deepEqual(results.src?.status, 'succeeded');
    assert.deepEqual(results.fetch, {
      status: 'failed',
      error: 'GET https://blogroll.example/ returned 404 ',
    });
    for (const id of ['links', 'feeds', 'opml', 'pub'])
      assert.deepEqual(results[id], { status: 'skipped' });
  });

  it('converts a value to its ancestor format along an edge', async () => {
    const subscriptions: Block = {
      id: 'list',
      type: 'source',
      value: { format: 'opml', list: false, data: parseOpml(fixture('subscriptions.opml')) },
      position: { x: 0, y: 0 },
    };
    const xpathOverXml = transform('urls', 'xpath-links', {
      expression: '//outline/@xmlUrl',
      input: 'xml',
    });
    const results = await runPipe(chain(subscriptions, xpathOverXml), stubContext({}));
    assert.deepEqual(results.urls, {
      status: 'succeeded',
      outputs: {
        out: {
          format: 'url',
          list: true,
          data: [
            'https://alice.example/feed.xml',
            'https://bob.example/atom.xml',
            'https://carol.example/rss',
          ],
        },
      },
    });
  });

  it('refuses to run an invalid pipe', async () => {
    const pipe = chain(
      source('src', 'https://a.example/'),
      transform('links', 'links'),
      publish('p', 'x'),
    );
    await assert.rejects(runPipe(pipe, stubContext({})), PipeInvalidError);
  });
});
