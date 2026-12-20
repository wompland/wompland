import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PipeInvalidError } from './analyze.ts';
import { runPipe } from './engine.ts';
import { parseOpml } from './formats/opml.ts';
import { formats } from './formats/index.ts';
import { blockFingerprints } from './run.ts';
import type { Block, PipeDraft } from './pipe.ts';
import { blogrollPipe, chain, edge, publish, source, transform } from './pipe-fixtures.ts';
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
    const results = await runPipe(blogrollPipe(), stubContext(blogrollPages), {});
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
    const results = await runPipe(blogrollPipe(), stubContext(blogrollPages), {});
    const feeds = results.feeds;
    assert.equal(feeds?.status, 'succeeded');
    assert.deepEqual(feeds.warnings, [
      'Item 3 dropped: No RSS or Atom feed link found at https://blogroll.example/people/carol/',
    ]);
  });

  it('fails the block that throws and skips everything downstream', async () => {
    const results = await runPipe(blogrollPipe(), stubContext({}), {});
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
    const results = await runPipe(chain(subscriptions, xpathOverXml), stubContext({}), {});
    assert.equal(results.urls?.status, 'succeeded');
    assert.deepEqual(results.urls.outputs, {
      out: {
        format: 'url',
        list: true,
        data: [
          'https://alice.example/feed.xml',
          'https://bob.example/atom.xml',
          'https://carol.example/rss',
        ],
      },
    });
  });

  it('refuses to run an invalid pipe', async () => {
    const pipe = chain(
      source('src', 'https://a.example/'),
      transform('links', 'links'),
      publish('p', 'x'),
    );
    await assert.rejects(runPipe(pipe, stubContext({}), {}), PipeInvalidError);
  });
});

/** The blogroll pipe with its fetch block set to stop when unchanged. */
function stoppingPipe(): PipeDraft {
  const pipe = blogrollPipe();
  return {
    ...pipe,
    blocks: pipe.blocks.map((block) =>
      block.id === 'fetch' ? { ...block, stopWhenUnchanged: true } : block,
    ),
  };
}

async function previousFingerprints(pipe: PipeDraft) {
  const results = await runPipe(pipe, stubContext(blogrollPages), {});
  return blockFingerprints({
    id: 'r',
    pipeId: 'p',
    cause: 'schedule',
    status: 'succeeded',
    blocks: results,
  });
}

describe('runPipe with a block that stops when unchanged', () => {
  it('marks the block unchanged and halts every block after it', async () => {
    const pipe = stoppingPipe();
    const results = await runPipe(pipe, stubContext(blogrollPages), {
      previous: await previousFingerprints(pipe),
    });
    assert.equal(results.fetch?.status, 'unchanged');
    for (const id of ['links', 'feeds', 'opml', 'pub'])
      assert.deepEqual(results[id], { status: 'halted' });
  });

  it('runs on when the output changed', async () => {
    const pipe = stoppingPipe();
    const previous = await previousFingerprints(pipe);
    const changed = { ...blogrollPages, 'https://blogroll.example/': '<ul class="blogroll"></ul>' };
    const results = await runPipe(pipe, stubContext(changed), { previous });
    assert.equal(results.fetch?.status, 'succeeded');
    assert.equal(results.pub?.status, 'succeeded');
  });

  it('still runs the blocks that are not downstream of it', async () => {
    const pipe = stoppingPipe();
    const other = source('other', 'https://alice.example/');
    const otherFetch = transform('other-fetch', 'fetch');
    const branched: PipeDraft = {
      ...pipe,
      blocks: [...pipe.blocks, other, otherFetch],
      edges: [...pipe.edges, edge('other', 'other-fetch')],
    };
    const previous = await previousFingerprints(branched);
    const results = await runPipe(branched, stubContext(blogrollPages), { previous });
    assert.equal(results.pub?.status, 'halted');
    assert.equal(results['other-fetch']?.status, 'succeeded');
  });

  it('runs every block when there is no previous fingerprint', async () => {
    const results = await runPipe(stoppingPipe(), stubContext(blogrollPages), {});
    assert.equal(results.fetch?.status, 'succeeded');
    assert.equal(results.pub?.status, 'succeeded');
  });
});
