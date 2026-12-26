import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore } from '../src/db/store.ts';
import { MIGRATIONS } from '../src/db/schema.ts';
import { LOCAL_OWNER } from '../src/owner.ts';
import { Clock } from '../src/poll/clock.ts';
import { Poller } from '../src/poll/poller.ts';
import {
  etagOf,
  HOUR,
  iso,
  remote,
  restart,
  start,
  usePushWorld,
  world,
} from './support/push-world.ts';
import { openConfig } from './support/config.ts';
import { follow } from './support/follow.ts';

usePushWorld();

const listUrl = () => `${world.base}/docs/list.opml`;
const feedUrl = () => `${world.base}/docs/feed.xml`;

function serveListAndFeed(): void {
  const cloud = `${world.base}/pleaseNotify`;
  const { hostname, port } = new URL(world.base);
  remote.documents['list.opml'] =
    `<?xml version="1.0"?><opml version="2.0" xmlns:source="https://source.scripting.com/">` +
    `<head><title>L</title><source:cloud>${cloud}</source:cloud></head>` +
    `<body><outline text="F" xmlUrl="${feedUrl()}"/></body></opml>`;
  remote.documents['feed.xml'] =
    `<?xml version="1.0"?><rss version="2.0"><channel><title>F</title>` +
    `<cloud domain="${hostname}" port="${port}" path="/pleaseNotify" registerProcedure="" protocol="http-post"/>` +
    `<item><guid>1</guid><title>One</title></item></channel></rss>`;
}

function serveWebSubFeed(): void {
  remote.documents['feed.xml'] =
    `<?xml version="1.0"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>F</title>` +
    `<atom:link rel="hub" href="${world.base}/hub"/><atom:link rel="self" href="${feedUrl()}"/>` +
    `<item><guid>1</guid><title>One</title></item></channel></rss>`;
}

let poller: Poller | undefined;

/** One poll of the list and its feed, by a poller running on the current River. */
async function pollEverything(): Promise<void> {
  await poller?.stop();
  poller = new Poller({
    store: world.store,
    config: openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }),
    onFeedUpdated: () => {},
    push: world.push,
    clock: new Clock(() => new Date(world.clock)),
    log: () => {},
  });
  follow(world.store, [listUrl()]);
  world.store.lists.sync([listUrl()], iso(0));
  await poller.refreshList(listUrl());
  await checkFeed();
}

/** One poll of the feed, and what it asks of its hub or cloud. */
async function checkFeed(): Promise<void> {
  await poller!.checkFeed(feedUrl());
  await poller!.pushSettled();
}

const registered = () => remote.cloud.map((r) => r.form.url1).sort();

beforeEach(serveListAndFeed);
afterEach(async () => {
  await poller?.stop();
  poller = undefined;
});

describe('push registration for a list and feed that answer 304', () => {
  it('registers both once push is turned on, though neither has changed', async () => {
    start(null);
    await pollEverything();
    expect(world.store.subscriptions.all()).toEqual([]);

    remote.served = [];
    restart();
    await pollEverything();

    expect(remote.served).toEqual(['list.opml 304', 'feed.xml 304']);
    expect(registered()).toEqual([feedUrl(), listUrl()].sort());
    expect(world.store.subscriptions.isLive(listUrl(), iso(0))).toBe(true);
    expect(world.store.subscriptions.isLive(feedUrl(), iso(0))).toBe(true);
  });

  it('checks the feed again at the push-backed interval once a 304 registers it', async () => {
    start(null);
    await pollEverything();

    restart();
    await pollEverything();

    expect(remote.served.at(-1)).toBe('feed.xml 304');
    const due = (offsetMs: number) =>
      world.store.feeds.due(iso(offsetMs), 10).map((feed) => feed.feedUrl);
    expect(due(5 * HOUR)).toEqual([]);
    expect(due(7 * HOUR)).toEqual([feedUrl()]);
  });

  it('registers a WebSub feed with its hub, though it has not changed', async () => {
    serveWebSubFeed();
    start(null);
    await pollEverything();
    expect(remote.hub).toEqual([]);

    restart();
    await pollEverything();

    expect(remote.served.at(-1)).toBe('feed.xml 304');
    expect(remote.hub.map((r) => [r.form['hub.mode'], r.form['hub.topic']])).toEqual([
      ['subscribe', feedUrl()],
    ]);
    expect(world.store.subscriptions.isLive(feedUrl(), iso(0))).toBe(true);
  });

  it('registers again when its subscription row has gone missing', async () => {
    await pollEverything();
    world.store.subscriptions.delete(listUrl());
    world.store.subscriptions.delete(feedUrl());
    remote.cloud = [];

    await pollEverything();

    expect(registered()).toEqual([feedUrl(), listUrl()].sort());
  });

  it('makes no request to the cloud server while the registration is fresh', async () => {
    await pollEverything();
    remote.cloud = [];

    await pollEverything();

    expect(remote.served.slice(-2)).toEqual(['list.opml 304', 'feed.xml 304']);
    expect(remote.cloud).toEqual([]);
  });
});

describe('a river that turns private', () => {
  it('keeps the push of its list and feeds, until it is deleted', async () => {
    serveWebSubFeed();
    await pollEverything();
    const river = world.store.rivers.listFor(LOCAL_OWNER)[0]!;
    world.store.rivers.update(LOCAL_OWNER, river.id, { ...river, isPrivate: true });
    poller!.syncLists();
    expect(world.store.subscriptions.all()).toHaveLength(2);

    for (const { id } of world.store.rivers.listFor(LOCAL_OWNER))
      world.store.rivers.delete(LOCAL_OWNER, id);
    poller!.syncLists();
    expect(world.store.subscriptions.all()).toEqual([]);
    await vi.waitFor(() => expect(remote.unsubscribeVerified).toBe(true));
  });
});

describe('a pushed feed that answers 410 Gone', () => {
  beforeEach(async () => {
    serveWebSubFeed();
    await pollEverything();
    remote.gone = ['feed.xml'];
    remote.hub = [];
    await checkFeed();
  });

  it('unsubscribes from its hub and keeps no registration', () => {
    expect(remote.hub.map((r) => [r.form['hub.mode'], r.form['hub.topic']])).toEqual([
      ['unsubscribe', feedUrl()],
    ]);
    expect(world.store.subscriptions.get(feedUrl())).toBeUndefined();
  });

  it('is not renewed when its lease runs out', async () => {
    remote.hub = [];
    world.clock += 2 * HOUR;
    await world.push.renewDue();
    expect(remote.hub.map((r) => r.form['hub.topic'])).not.toContain(feedUrl());
  });
});

describe('a pushed feed that moves permanently', () => {
  const movedUrl = () => `${world.base}/docs/moved.xml`;

  beforeEach(async () => {
    serveWebSubFeed();
    await pollEverything();
    remote.documents['moved.xml'] = remote.documents['feed.xml']!.replace(feedUrl(), movedUrl());
    remote.moved['feed.xml'] = 'moved.xml';
    remote.hub = [];
    await checkFeed();
  });

  it('unsubscribes the old URL from its hub and subscribes the new one', () => {
    expect(remote.hub.map((r) => [r.form['hub.mode'], r.form['hub.topic']])).toEqual([
      ['unsubscribe', feedUrl()],
      ['subscribe', movedUrl()],
    ]);
    expect(world.store.subscriptions.get(feedUrl())).toBeUndefined();
    expect(world.store.subscriptions.isLive(movedUrl(), iso(0))).toBe(true);
  });
});

describe('a database from before feeds stored their push details', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'river-'));
  });
  afterEach(() => {
    world.store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** The feed was fully fetched under the old schema, so it holds a matching ETag. */
  function oldDatabase(path: string): void {
    const db = new DatabaseSync(path);
    db.exec(
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    MIGRATIONS.slice(0, 2).forEach((sql, index) => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(index + 1, iso(0));
    });
    db.prepare(
      `INSERT INTO feeds (feed_url, when_created, when_last_listed, next_check_at, etag, fetched)
       VALUES (?, ?, ?, ?, ?, 1)`,
    ).run(feedUrl(), iso(0), iso(0), iso(0), etagOf(remote.documents['feed.xml'] ?? ''));
    db.close();
  }

  it('fetches each feed in full once more and registers it', async () => {
    const path = join(dir, 'river.db');
    oldDatabase(path);
    world.store = openStore(path);
    restart();

    await pollEverything();

    expect(remote.served).toContain('feed.xml 200');
    expect(registered()).toContain(feedUrl());
    expect(world.store.subscriptions.isLive(feedUrl(), iso(0))).toBe(true);
  });
});
