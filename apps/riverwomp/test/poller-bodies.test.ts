import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { Background } from '../src/poll/background.ts';
import { Clock } from '../src/poll/clock.ts';
import { FeedChecker } from '../src/poll/feed-checker.ts';
import type { FeedRecord } from '../src/types.ts';
import { openConfig } from './support/config.ts';
import { follow } from './support/follow.ts';

const NOW = Date.parse('2026-11-13T12:00:00.000Z');
const LIST = 'https://example.com/list.opml';
const ETAG = '"v1"';

let server: Server;
let feedUrl: string;
let feedXml: string;
let fullFetches: number;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.headers['if-none-match'] === ETAG)
      return void res.writeHead(304, { connection: 'close' }).end();
    fullFetches += 1;
    res
      .writeHead(200, {
        'content-type': 'application/xml',
        etag: ETAG,
        connection: 'close',
      })
      .end(feedXml);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  feedUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed.xml`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  fullFetches = 0;
});

const rss = (items: string) =>
  '<?xml version="1.0"?><rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>F</title>' +
  `${items}</channel></rss>`;
const DRUMMER = rss(
  '<item><guid>plain</guid><title>Plain</title><description>Text</description></item>' +
    '<item><guid>marked</guid><title>Marked</title><source:markdown>Some *markdown*</source:markdown></item>' +
    '<item><guid>outlined</guid><description>Hi</description><source:markdown>Not shown</source:markdown>' +
    '<source:outline text="Top"><source:outline text="A &lt;b&gt;bold&lt;/b&gt; line"/></source:outline></item>',
);

function open(): Store {
  const store = openStore(':memory:');
  follow(store, [LIST]);
  store.lists.sync([LIST], new Date(NOW).toISOString());
  store.lists.recordFetched(
    LIST,
    { head: {}, outlines: [{ xmlUrl: feedUrl, title: 'F' }] },
    new Date(NOW).toISOString(),
  );
  return store;
}

/** Polls the feed once. Returns the feeds the poll announced as updated. */
async function poll(store: Store): Promise<string[]> {
  const announced: string[] = [];
  const context = {
    store,
    config: openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }),
    onFeedUpdated: (feed: FeedRecord) => announced.push(feed.feedUrl),
    push: { syncFeed: async () => {} } as never,
    clock: new Clock(() => new Date(NOW)),
    log: () => {},
  };
  const pushes = new Background(() => {});
  await new FeedChecker(context, new AbortController().signal, pushes).check(feedUrl);
  await pushes.settled();
  return announced;
}

const bodies = (store: Store) =>
  Object.fromEntries(
    store.items.riverRows(LIST, 300).map((row) => [row.title ?? 'untitled', row.body]),
  );

describe('a poll of a feed with source fields', () => {
  it('stores a body for every item: plain, markdown and outline', async () => {
    feedXml = DRUMMER;
    const store = open();
    expect(await poll(store)).toEqual([feedUrl]);
    expect(bodies(store)).toEqual({
      Plain:
        '<div class="divTitledItem"><div class="divTitle">Plain</div><div class="divTitledItemBody">Text</div></div>',
      Marked:
        '<div class="divTitledItem"><div class="divTitle">Marked</div><div class="divTitledItemBody">' +
        '<div class="divMarkdownGeneratedText"><p>Some <em>markdown</em></p>\n</div></div></div>',
      untitled:
        '<div class="divTitledItem"><div class="divTitle"><span class="spTitleLink">Top</span></div>' +
        '<ul class="ulLevel0"><li>A <b>bold</b> line</li></ul></div>',
    });
    store.close();
  });

  it('keeps the feed’s validators, so the next poll is a 304 that changes nothing', async () => {
    feedXml = DRUMMER;
    const store = open();
    await poll(store);
    const first = bodies(store);
    expect(store.feeds.pollState(feedUrl)?.etag).toBe(ETAG);
    expect(await poll(store)).toEqual([]);
    expect(fullFetches).toBe(1);
    expect(bodies(store)).toEqual(first);
    store.close();
  });

  it('sends FeedLand clients each item’s description and neither source field', async () => {
    feedXml = DRUMMER;
    const store = open();
    await poll(store);
    const sent = store.items.forFeed(feedUrl, 5);
    expect(sent.map((item) => item.description).sort()).toEqual([
      '<p>Some <em>markdown</em></p>',
      'Hi',
      'Text',
    ]);
    for (const item of sent) {
      expect(item).not.toHaveProperty('markdowntext');
      expect(item).not.toHaveProperty('outline');
    }
    store.close();
  });
});
