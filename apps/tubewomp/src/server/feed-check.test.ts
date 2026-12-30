import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Url } from '@wompland/domain';
import { formats } from '../core/formats/index.ts';
import { serializeOpml } from '../core/formats/opml.ts';
import { chain, publish, source } from '../core/pipe-fixtures.ts';
import { checkPublishedFeeds } from './feed-check.ts';
import { LOCAL_OWNER, Store } from './store.ts';

const SITE = 'https://alice.example/' as Url;
const FEED = 'https://alice.example/feed.xml' as Url;
const alice = { title: 'Alice', feedUrl: FEED, siteUrl: SITE };

let store: Store;
let server: Server;
let asked: string[][];
let answer: { status: number; body: unknown };

beforeEach(async () => {
  store = new Store(':memory:');
  asked = [];
  answer = { status: 200, body: { problems: [] } };
  server = createServer((request, response) => {
    void json(request).then((body) => {
      asked.push((body as { urls: string[] }).urls);
      response.writeHead(answer.status).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(() => {
  server.close();
  store.close();
});

function publishList(feedUrls: Url[]): void {
  const pipe = store.createPipe(LOCAL_OWNER, {
    ...chain(source('site', SITE), publish('out', 'blogs')),
    name: 'Blogs',
  });
  const subscriptions = feedUrls.map((feedUrl) => ({ title: feedUrl, feedUrl }));
  store.publish({
    slug: 'blogs',
    pipeId: pipe.id,
    contentType: formats.opml.contentType,
    body: serializeOpml({ title: 'Blogs', subscriptions }),
    runId: 'run',
    updatedAt: new Date().toISOString(),
  });
}

function check(): Promise<void> {
  const { port } = server.address() as AddressInfo;
  return checkPublishedFeeds(store, { origin: `http://127.0.0.1:${port}`, userAgent: 'Test' });
}

const problem = (kind: string, readAs = 'feed') => ({ url: FEED, readAs, kind });

describe('checkPublishedFeeds', () => {
  beforeEach(() => store.saveDiscoveredFeed(SITE, alice, new Date()));

  for (const kind of ['failing', 'gone']) {
    it(`forgets where it found a feed that is ${kind}, and remembers that it is broken`, async () => {
      publishList([FEED]);
      answer.body = { problems: [problem(kind)] };
      await check();
      assert.deepEqual(asked, [[FEED]]);
      assert.equal(store.findDiscoveredFeed(SITE, new Date()), undefined);
      assert.equal(store.isReportedBroken(FEED), true);
    });
  }

  it('leaves alone a feed that only moved, and an address that is broken as a list', async () => {
    publishList([FEED]);
    answer.body = { problems: [problem('moved'), problem('failing', 'list')] };
    await check();
    assert.deepEqual(store.findDiscoveredFeed(SITE, new Date()), alice);
    assert.equal(store.isReportedBroken(FEED), false);
  });

  it('asks nothing when no list is published', async () => {
    await check();
    assert.deepEqual(asked, []);
  });

  it('asks about a long list in parts', async () => {
    publishList(Array.from({ length: 1_001 }, (_, i) => `https://site${i}.example/feed` as Url));
    await check();
    assert.deepEqual(
      asked.map((urls) => urls.length),
      [1_000, 1],
    );
  });

  it('forgets nothing when RiverWomp answers with an error', async () => {
    publishList([FEED]);
    answer.status = 503;
    await assert.rejects(check(), /\/api\/problems answered 503/);
    assert.deepEqual(store.findDiscoveredFeed(SITE, new Date()), alice);
  });
});

describe('a feed reported as broken', () => {
  it('is so until it is found and read again', () => {
    store.reportBrokenFeeds([FEED]);
    store.saveDiscoveredFeed(SITE, 'none', new Date());
    assert.equal(store.isReportedBroken(FEED), true);
    store.saveDiscoveredFeed(SITE, alice, new Date());
    assert.equal(store.isReportedBroken(FEED), false);
  });
});
