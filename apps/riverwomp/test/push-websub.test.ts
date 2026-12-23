import { beforeEach, describe, expect, it } from 'vitest';

import {
  callbackPath,
  cloudFeed,
  FEED,
  untokenedPath,
  HOUR,
  iso,
  LIST,
  listFeeds,
  PUBLIC_URL,
  pushContent,
  remote,
  restart,
  SELF,
  sign,
  START,
  usePushWorld,
  verification,
  webSubFeed,
  world,
} from './support/push-world.ts';

usePushWorld();

describe('WebSub', () => {
  it('subscribes at the hub in preference to the cloud', async () => {
    await world.push.syncFeed(FEED, { ...cloudFeed('http-post'), ...webSubFeed() });

    expect(remote.cloud).toEqual([]);
    expect(remote.hub).toHaveLength(1);
    expect(remote.hub[0]?.userAgent).toBe('River-test');
    expect(remote.hub[0]?.form).toEqual({
      'hub.mode': 'subscribe',
      'hub.topic': SELF,
      'hub.callback': expect.stringMatching(
        new RegExp(`^${PUBLIC_URL}${untokenedPath(FEED)}/[\\w-]{43}$`),
      ),
      'hub.secret': world.store.subscriptions.get(FEED)?.secret,
      'hub.lease_seconds': String(10 * 24 * 3600),
      'hub.verify': 'async',
    });
    expect(world.store.subscriptions.get(FEED)?.secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives each subscription its own callback token', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    const first = callbackPath();
    await world.push.drop(FEED);
    await world.push.syncFeed(FEED, webSubFeed());

    expect(callbackPath()).not.toBe(first);
  });

  it('confirms on intent verification and keeps the lease the hub granted', async () => {
    await world.push.syncFeed(FEED, webSubFeed());

    expect(world.store.subscriptions.get(FEED)).toMatchObject({
      protocol: 'websub',
      topic: SELF,
      whenConfirmed: iso(0),
      expiresAt: iso(HOUR),
      lastError: null,
    });
  });

  it('stays unconfirmed until the hub verifies', async () => {
    remote.hubVerifies = false;
    await world.push.syncFeed(FEED, webSubFeed());

    expect(world.store.subscriptions.get(FEED)).toMatchObject({
      whenConfirmed: null,
      lastError: null,
    });
    expect(world.store.subscriptions.isLive(FEED, iso(0))).toBe(false);
  });

  it('answers 404 to a verification for a topic it did not ask for', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    const elsewhere = {
      'hub.mode': 'subscribe',
      'hub.topic': 'https://elsewhere.example/',
    };

    expect((await verification(callbackPath(), elsewhere)).status).toBe(404);
    expect((await verification(`${untokenedPath(LIST)}/x`, elsewhere)).status).toBe(404);
  });

  it.each([
    ['no token', ''],
    ['a wrong token', `/${'A'.repeat(43)}`],
  ])('refuses a forged subscribe verification with %s', async (_name, suffix) => {
    remote.hubVerifies = false;
    await world.push.syncFeed(FEED, webSubFeed());
    const res = await verification(`${untokenedPath(FEED)}${suffix}`, {
      'hub.mode': 'subscribe',
      'hub.lease_seconds': '864000',
    });

    expect(res.status).toBe(404);
    expect(world.store.subscriptions.get(FEED)?.whenConfirmed).toBeNull();
  });

  it('refuses a forged denial, so the subscription stays live', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    const res = await verification(`${untokenedPath(FEED)}/${'A'.repeat(43)}`, {
      'hub.mode': 'denied',
    });

    expect(res.status).toBe(404);
    expect(world.store.subscriptions.isLive(FEED, iso(0))).toBe(true);
  });

  it('refuses a subscribe verification once no registration is pending', async () => {
    remote.hubLeaseSeconds = 30 * 24 * 3600;
    await world.push.syncFeed(FEED, webSubFeed());
    const confirmed = world.store.subscriptions.get(FEED);
    world.clock = START + 2 * HOUR;
    const res = await verification(callbackPath(), { 'hub.mode': 'subscribe' });

    expect(res.status).toBe(404);
    expect(world.store.subscriptions.get(FEED)).toEqual(confirmed);
  });

  it('lets the hub revoke a subscription long after it confirmed it', async () => {
    remote.hubLeaseSeconds = 30 * 24 * 3600;
    await world.push.syncFeed(FEED, webSubFeed());
    world.clock = START + 48 * HOUR;
    restart();
    const res = await verification(callbackPath(), {
      'hub.mode': 'denied',
      'hub.reason': 'publisher revoked',
    });

    expect(res.status).toBe(200);
    expect(world.store.subscriptions.isLive(FEED, iso(48 * HOUR))).toBe(false);
    expect(world.store.subscriptions.get(FEED)?.lastError).toBe(
      'Hub denied the subscription: publisher revoked',
    );
  });

  it('refuses a late denial that names another topic', async () => {
    remote.hubLeaseSeconds = 30 * 24 * 3600;
    await world.push.syncFeed(FEED, webSubFeed());
    world.clock = START + 2 * HOUR;
    const res = await verification(callbackPath(), {
      'hub.mode': 'denied',
      'hub.topic': 'https://blog.example/other',
    });

    expect(res.status).toBe(404);
    expect(world.store.subscriptions.isLive(FEED, iso(2 * HOUR))).toBe(true);
  });

  it('refuses a verification that arrives after a restart', async () => {
    remote.hubVerifies = false;
    await world.push.syncFeed(FEED, webSubFeed());
    restart();

    expect((await verification(callbackPath(), { 'hub.mode': 'subscribe' })).status).toBe(404);
  });

  it.each([
    ['an absurdly long', 1e15, 30 * 24 * HOUR],
    ['a very short', 60, HOUR],
  ])('clamps %s lease', async (_name, granted, kept) => {
    remote.hubLeaseSeconds = granted;
    await world.push.syncFeed(FEED, webSubFeed());

    expect(world.store.subscriptions.get(FEED)?.expiresAt).toBe(iso(kept));
  });

  it('retries on the timer when the hub never verified', async () => {
    remote.hubVerifies = false;
    await world.push.syncFeed(FEED, webSubFeed());
    remote.hubVerifies = true;
    world.clock = START + HOUR;
    await world.push.renewDue();

    expect(world.store.subscriptions.isLive(FEED, iso(HOUR))).toBe(true);
  });

  it('records a denial and stops counting the subscription as live', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    const res = await verification(callbackPath(), {
      'hub.mode': 'denied',
      'hub.reason': 'not allowed',
    });

    expect(res.status).toBe(200);
    expect(world.store.subscriptions.get(FEED)).toMatchObject({
      whenConfirmed: null,
      lastError: 'Hub denied the subscription: not allowed',
    });
  });

  it.each(['sha1', 'sha256', 'sha384', 'sha512'])(
    're-fetches the feed on a push signed with %s',
    async (algorithm) => {
      await world.push.syncFeed(FEED, webSubFeed());
      const res = await pushContent('<rss/>', sign(algorithm, '<rss/>'));

      expect(res.status).toBe(200);
      expect(world.notified).toEqual([FEED]);
    },
  );

  it.each([
    ['a signature over another body', () => sign('sha256', '<other/>')],
    ['an unknown algorithm', () => `md5=${'0'.repeat(32)}`],
    ['no signature', () => undefined],
  ])('accepts and ignores a push with %s', async (_name, signature) => {
    await world.push.syncFeed(FEED, webSubFeed());
    const res = await pushContent('<rss/>', signature());

    expect(res.status).toBe(200);
    expect(world.notified).toEqual([]);
  });

  it('answers 410 to a push for a feed it has no subscription for', async () => {
    const res = await pushContent('<rss/>', undefined, `${untokenedPath(FEED)}/x`);

    expect(res.status).toBe(410);
  });

  it('does nothing while the lease has more than half left', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    world.clock = START + 0.4 * HOUR;
    await world.push.syncFeed(FEED, webSubFeed());
    await world.push.renewDue();

    expect(remote.hub).toHaveLength(1);
  });

  it('renews before the lease ends, with the same secret', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    world.clock = START + 0.5 * HOUR;
    await world.push.renewDue();

    expect(remote.hub.map((r) => r.form['hub.mode'])).toEqual(['subscribe', 'subscribe']);
    expect(remote.hub[1]?.form['hub.secret']).toBe(remote.hub[0]?.form['hub.secret']);
    expect(world.store.subscriptions.get(FEED)?.expiresAt).toBe(iso(1.5 * HOUR));
  });

  it('unsubscribes on drop and confirms the hub’s verification', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    await world.push.drop(FEED);

    expect(remote.hub[1]?.form).toEqual({
      'hub.mode': 'unsubscribe',
      'hub.topic': SELF,
      'hub.callback': remote.hub[0]?.form['hub.callback'],
      'hub.verify': 'async',
    });
    expect(remote.unsubscribeVerified).toBe(true);
    expect(world.store.subscriptions.get(FEED)).toBeUndefined();
  });

  it('refuses an unsubscribe verification for a topic it still wants', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    const res = await verification(callbackPath(), { 'hub.mode': 'unsubscribe' });

    expect(res.status).toBe(404);
  });

  it('unsubscribes when the feed stops declaring a hub', async () => {
    await world.push.syncFeed(FEED, webSubFeed());
    await world.push.syncFeed(FEED, {});

    expect(remote.hub.map((r) => r.form['hub.mode'])).toEqual(['subscribe', 'unsubscribe']);
    expect(world.store.subscriptions.get(FEED)).toBeUndefined();
  });
});

describe('a renewal pass that overlaps other work', () => {
  const LATER = 'https://zz.example/feed.xml';
  const LAST = 'https://zzz.example/feed.xml';
  beforeEach(() => listFeeds(FEED, LATER, LAST));

  /** A row the hub never confirmed. The pass takes `FEED`, `LATER`, then `LAST`. */
  function storeUnconfirmed(resourceUrl: string) {
    world.store.subscriptions.put({
      resourceUrl,
      protocol: 'websub',
      endpoint: `${world.base}/hub`,
      topic: SELF,
      secret: 'ab'.repeat(32),
      whenConfirmed: null,
      expiresAt: null,
      lastAttemptAt: null,
      lastError: null,
    });
  }

  const subscribesFor = (resourceUrl: string) =>
    remote.hub.filter(
      ({ form }) =>
        form['hub.mode'] === 'subscribe' &&
        form['hub.callback']?.includes(untokenedPath(resourceUrl)),
    );

  it('leaves alone a row that was dropped while the pass was running', async () => {
    [FEED, LATER, LAST].forEach(storeUnconfirmed);
    const pass = world.push.renewDue();
    await world.push.drop(LATER);
    await pass;

    expect(world.store.subscriptions.get(LATER)).toBeUndefined();
    expect(subscribesFor(LATER)).toEqual([]);
    expect(subscribesFor(LAST)).toHaveLength(1);
  });

  it('keeps the registration a sync made while the pass was running', async () => {
    storeUnconfirmed(FEED);
    storeUnconfirmed(LATER);
    const pass = world.push.renewDue();
    await world.push.syncFeed(LATER, webSubFeed());
    const synced = world.store.subscriptions.get(LATER);
    await pass;

    expect(synced?.whenConfirmed).not.toBeNull();
    expect(world.store.subscriptions.get(LATER)).toEqual(synced);
    expect(subscribesFor(LATER)).toHaveLength(1);
  });

  it('subscribes once when a sync arrives while the pass is registering the row', async () => {
    storeUnconfirmed(LATER);
    const pass = world.push.renewDue();
    await world.push.syncFeed(LATER, webSubFeed());
    await pass;

    expect(subscribesFor(LATER)).toHaveLength(1);
    expect(world.store.subscriptions.isLive(LATER, iso(0))).toBe(true);
  });
});
