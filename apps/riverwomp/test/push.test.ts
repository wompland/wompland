import { beforeEach, describe, expect, it } from 'vitest';

import { MAX_ERROR_LENGTH } from '../src/parse/limits.ts';
import { LOCAL_OWNER } from '../src/owner.ts';
import { MAX_REPLY_BYTES } from '../src/push/http.ts';

import {
  cloudFeed,
  HOUR,
  iso,
  LIST,
  FEED,
  listFeeds,
  listHead,
  remote,
  restart,
  start,
  START,
  usePushWorld,
  webSubFeed,
  world,
} from './support/push-world.ts';

usePushWorld();

describe('rssCloud registration', () => {
  it('registers a list with the callback split into pleaseNotify params', async () => {
    await world.push.syncList(LIST, listHead());

    expect(remote.cloud).toEqual([
      {
        form: {
          notifyProcedure: '',
          domain: 'river.example',
          port: '443',
          path: '/rsscloud',
          protocol: 'http-post',
          url1: LIST,
        },
        userAgent: 'River-test',
      },
    ]);
    expect(world.store.subscriptions.get(LIST)).toMatchObject({
      protocol: 'rsscloud',
      endpoint: `${world.base}/pleaseNotify`,
      whenConfirmed: iso(0),
      expiresAt: iso(25 * HOUR),
      lastError: null,
    });
    expect(world.store.subscriptions.isLive(LIST, iso(0))).toBe(true);
  });

  it('registers a feed that declares an http-post cloud', async () => {
    await world.push.syncFeed(FEED, cloudFeed('http-post'));

    expect(remote.cloud.map((r) => r.form.url1)).toEqual([FEED]);
    expect(world.store.subscriptions.isLive(FEED, iso(0))).toBe(true);
  });

  it('registers a list and feed that only a private river uses', async () => {
    const [river] = world.store.rivers.listFor(LOCAL_OWNER);
    world.store.rivers.update(LOCAL_OWNER, river!.id, { ...river!, isPrivate: true });

    await world.push.syncList(LIST, listHead());
    await world.push.syncFeed(FEED, cloudFeed('http-post'));

    expect(remote.cloud.map(({ form }) => form.url1)).toEqual([LIST, FEED]);
    expect(world.store.subscriptions.isLive(LIST, iso(0))).toBe(true);
    expect(world.store.subscriptions.isLive(FEED, iso(0))).toBe(true);
  });

  it('registers nothing for a list and feed that no river uses, and lets go of those it had', async () => {
    await world.push.syncList(LIST, listHead());
    await world.push.syncFeed(FEED, cloudFeed('http-post'));
    world.store.lists.sync([], iso(0));
    remote.cloud = [];

    await world.push.syncList(LIST, listHead());
    await world.push.syncFeed(FEED, cloudFeed('http-post'));

    expect(remote.cloud).toEqual([]);
    expect(world.store.subscriptions.all()).toEqual([]);
  });

  it('stores nothing and logs once for a cloud protocol it does not speak', async () => {
    await world.push.syncFeed(FEED, cloudFeed('xml-rpc'));
    await world.push.syncFeed(FEED, cloudFeed('xml-rpc'));

    expect(remote.cloud).toEqual([]);
    expect(world.store.subscriptions.get(FEED)).toBeUndefined();
    expect(world.logged.filter((line) => line.includes('xml-rpc'))).toHaveLength(1);
  });

  it('remembers at most a thousand feeds it logged, so many new feeds cannot grow it', async () => {
    const feeds = Array.from({ length: 1_001 }, (_, n) => `https://f${n}.example/feed.xml`);
    listFeeds(...feeds);
    for (const url of [...feeds, 'https://f0.example/feed.xml'])
      await world.push.syncFeed(url, cloudFeed('xml-rpc'));

    const f0 = world.logged.filter((line) => line.includes('https://f0.example/'));
    expect(f0).toHaveLength(2);
  });

  it('does nothing while the registration is under 24 hours old', async () => {
    await world.push.syncList(LIST, listHead());
    world.clock = START + 23 * HOUR + 55 * 60_000;
    await world.push.syncList(LIST, listHead());
    await world.push.renewDue();

    expect(remote.cloud).toHaveLength(1);
  });

  it('registers again once the registration is 24 hours old', async () => {
    await world.push.syncList(LIST, listHead());
    world.clock = START + 24 * HOUR;
    await world.push.syncList(LIST, listHead());

    expect(remote.cloud).toHaveLength(2);
    expect(world.store.subscriptions.get(LIST)?.whenConfirmed).toBe(iso(24 * HOUR));
  });

  it('renews on the timer for a resource that is never synced again', async () => {
    await world.push.syncList(LIST, listHead());
    world.clock = START + 24 * HOUR;
    await world.push.renewDue();

    expect(remote.cloud).toHaveLength(2);
    expect(world.store.subscriptions.get(LIST)?.expiresAt).toBe(iso(49 * HOUR));
  });

  it('registers again when the list names a different cloud server', async () => {
    await world.push.syncList(LIST, listHead());
    await world.push.syncList(LIST, { 'source:cloud': `${world.base}/broken` });

    expect(world.store.subscriptions.get(LIST)).toMatchObject({
      endpoint: `${world.base}/broken`,
      whenConfirmed: null,
      lastError: 'HTTP 500: nope',
    });
  });

  it('keeps 1,000 characters of a long refusal', async () => {
    remote.cloudAccepts = false;
    remote.cloudRefusal = 'A'.repeat(10_000);
    await world.push.syncList(LIST, listHead());

    expect(world.store.subscriptions.get(LIST)?.lastError).toHaveLength(MAX_ERROR_LENGTH);
  });

  it('reads no more of a reply than MAX_REPLY_BYTES, and records why', async () => {
    remote.cloudAccepts = false;
    remote.cloudRefusal = 'A'.repeat(MAX_REPLY_BYTES);
    await world.push.syncList(LIST, listHead());

    expect(world.store.subscriptions.get(LIST)?.lastError).toBe(
      `Response larger than ${MAX_REPLY_BYTES} bytes`,
    );
  });

  it('records a refusal, then waits an hour before it tries again', async () => {
    remote.cloudAccepts = false;
    await world.push.syncList(LIST, listHead());
    await world.push.syncList(LIST, listHead());

    expect(remote.cloud).toHaveLength(1);
    expect(world.store.subscriptions.get(LIST)).toMatchObject({
      whenConfirmed: null,
      lastError: 'The handler test failed.',
    });
    expect(world.logged.join('\n')).toContain('The handler test failed.');

    remote.cloudAccepts = true;
    world.clock = START + HOUR;
    await world.push.syncList(LIST, listHead());

    expect(world.store.subscriptions.isLive(LIST, iso(HOUR))).toBe(true);
  });

  it('retries a failed first registration on the timer, without another sync', async () => {
    remote.cloudAccepts = false;
    await world.push.syncList(LIST, listHead());
    remote.cloudAccepts = true;
    world.clock = START + HOUR;
    await world.push.renewDue();

    expect(remote.cloud).toHaveLength(2);
    expect(world.store.subscriptions.isLive(LIST, iso(HOUR))).toBe(true);
  });

  it('keeps waiting out the hour after a restart', async () => {
    remote.cloudAccepts = false;
    await world.push.syncList(LIST, listHead());
    remote.cloudAccepts = true;
    restart();
    world.clock = START + 0.5 * HOUR;
    await world.push.renewDue();

    expect(remote.cloud).toHaveLength(1);

    world.clock = START + HOUR;
    await world.push.renewDue();

    expect(world.store.subscriptions.isLive(LIST, iso(HOUR))).toBe(true);
  });

  it('retries a registration that keeps failing once an hour', async () => {
    remote.cloudAccepts = false;
    await world.push.syncList(LIST, listHead());
    const attemptsAfter = async (hours: number) => {
      world.clock = START + hours * HOUR;
      await world.push.renewDue();
      return remote.cloud.length;
    };

    expect(await attemptsAfter(0.5)).toBe(1);
    expect(await attemptsAfter(1)).toBe(2);
    expect(await attemptsAfter(1.5)).toBe(2);
    expect(await attemptsAfter(2)).toBe(3);
    expect(await attemptsAfter(30)).toBe(4);
  });

  describe('renewing a confirmed registration the server now refuses', () => {
    const MINUTE = 60_000;

    /** The hours, out of those given, at which the timer made a request. */
    async function attemptedAt(hours: number[], offsetMs = 0): Promise<number[]> {
      const attempted: number[] = [];
      for (const hour of hours) {
        const before = remote.cloud.length;
        world.clock = START + hour * HOUR + offsetMs;
        await world.push.renewDue();
        if (remote.cloud.length > before) attempted.push(hour);
      }
      return attempted;
    }

    const hoursFrom = (first: number, last: number) =>
      Array.from({ length: last - first + 1 }, (_, i) => first + i);

    beforeEach(async () => {
      await world.push.syncList(LIST, listHead());
      remote.cloudAccepts = false;
    });

    it('retries every hour while the lease is live, and recovers with the server', async () => {
      expect(await attemptedAt(hoursFrom(22, 27))).toEqual([24, 25, 26, 27]);

      remote.cloudAccepts = true;
      expect(await attemptedAt([28])).toEqual([28]);
      expect(world.store.subscriptions.isLive(LIST, iso(28 * HOUR))).toBe(true);
    });

    it('retries an hour after a failed attempt, checking every five minutes', async () => {
      const attempts: number[] = [];
      for (let minute = 24 * 60 + 1; minute <= 26 * 60 + 5; minute += 5) {
        const before = remote.cloud.length;
        world.clock = START + minute * MINUTE;
        await world.push.renewDue();
        if (remote.cloud.length > before) attempts.push(minute - 24 * 60);
      }
      expect(attempts).toEqual([1, 61, 121]);
    });

    it('keeps retrying every hour after the lease lapsed', async () => {
      expect(await attemptedAt(hoursFrom(24, 73))).toEqual(hoursFrom(24, 73));
    });
  });

  it('never registers an unsupported protocol from the timer', async () => {
    await world.push.syncFeed(FEED, cloudFeed('xml-rpc'));
    world.clock = START + 48 * HOUR;
    restart();
    await world.push.renewDue();

    expect(remote.cloud).toEqual([]);
  });

  it('registers once the feed changes to a protocol it speaks', async () => {
    await world.push.syncFeed(FEED, cloudFeed('xml-rpc'));
    await world.push.syncFeed(FEED, cloudFeed('http-post'));

    expect(world.store.subscriptions.get(FEED)?.lastError).toBeNull();
    expect(world.store.subscriptions.isLive(FEED, iso(0))).toBe(true);
  });

  it('lets go of a registration when the feed changes to a protocol it does not speak', async () => {
    await world.push.syncFeed(FEED, cloudFeed('http-post'));
    await world.push.syncFeed(FEED, cloudFeed('xml-rpc'));
    world.clock = START + 23 * HOUR;
    await world.push.renewDue();

    expect(remote.cloud).toHaveLength(1);
    expect(world.store.subscriptions.get(FEED)).toBeUndefined();
  });

  it('records an unreachable server instead of throwing', async () => {
    await expect(
      world.push.syncList(LIST, { 'source:cloud': 'http://127.0.0.1:1/pleaseNotify' }),
    ).resolves.toBeUndefined();

    expect(world.store.subscriptions.get(LIST)?.lastError).toBeTruthy();
  });

  it('forgets the registration when the list stops naming a cloud server', async () => {
    await world.push.syncList(LIST, listHead());
    await world.push.syncList(LIST, { title: 'List' });

    expect(world.store.subscriptions.get(LIST)).toBeUndefined();
  });

  it('drops a registration without calling the server', async () => {
    await world.push.syncList(LIST, listHead());
    await world.push.drop(LIST);

    expect(remote.cloud).toHaveLength(1);
    expect(world.store.subscriptions.get(LIST)).toBeUndefined();
  });
});

describe('rssCloud callback', () => {
  const challenge = (url: string) =>
    world.push.routes.request(`/rsscloud?${new URLSearchParams({ url, challenge: 'abc123' })}`);
  const notify = (url: string) =>
    world.push.routes.request('/rsscloud', {
      method: 'POST',
      body: new URLSearchParams({ url }),
    });

  it('does not say that a URL is registered once the server has answered', async () => {
    await world.push.syncList(LIST, listHead());
    expect(world.store.subscriptions.isLive(LIST, iso(0))).toBe(true);

    expect((await challenge(LIST)).status).toBe(404);
  });

  it('refuses a challenge for a URL it never registered', async () => {
    expect((await challenge('https://elsewhere.example/feed.xml')).status).toBe(404);
  });

  it('re-fetches a registered URL when the server notifies', async () => {
    await world.push.syncList(LIST, listHead());
    const res = await notify(LIST);

    expect(res.status).toBe(200);
    expect(world.notified).toEqual([LIST]);
  });

  it('refuses a notification body over the limit without reading it all', async () => {
    await world.push.syncList(LIST, listHead());
    const res = await world.push.routes.request('/rsscloud', {
      method: 'POST',
      body: new URLSearchParams({ url: LIST, padding: 'x'.repeat(64 * 1024) }),
    });

    expect(res.status).toBe(413);
    expect(world.notified).toEqual([]);
  });

  it('accepts and ignores a notification for an unknown URL', async () => {
    const res = await notify('https://elsewhere.example/feed.xml');

    expect(res.status).toBe(200);
    expect(world.notified).toEqual([]);
  });
});

describe('without a public URL', () => {
  beforeEach(() => start(null));

  it('makes no outbound requests and stores nothing', async () => {
    await world.push.syncList(LIST, listHead());
    await world.push.syncFeed(FEED, webSubFeed());
    await world.push.syncFeed(FEED, cloudFeed('http-post'));
    await world.push.renewDue();
    await world.push.drop(FEED);

    expect(remote.cloud).toEqual([]);
    expect(remote.hub).toEqual([]);
    expect(world.store.subscriptions.all()).toEqual([]);
  });

  it('still answers the callback routes', async () => {
    const res = await world.push.routes.request('/rsscloud', {
      method: 'POST',
      body: new URLSearchParams({ url: LIST }),
    });

    expect(res.status).toBe(200);
    expect(world.notified).toEqual([]);
  });
});
