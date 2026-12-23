import { Hono } from 'hono';

import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { FeedPush } from '../types.ts';
import type { CallbackDeps } from './context.ts';
import { desiredForFeed, desiredForList } from './desired.ts';
import { createPostForm } from './http.ts';
import { PendingVerifications } from './pending.ts';
import { Registrar } from './registrar.ts';
import { RssCloudClient } from './rsscloud.ts';
import { rssCloudRoutes } from './rsscloud-routes.ts';
import { WebSubClient } from './websub.ts';
import { webSubRoutes } from './websub-routes.ts';

export interface PushDeps {
  store: Store;
  config: Config;
  log: (msg: string) => void;
  /** A list or feed changed upstream. The poller re-fetches it, skipping any TTL. */
  onNotify: (resourceUrl: string) => void;
  now?: () => Date;
}

export interface Push {
  /** Callback routes: rssCloud notify/challenge and WebSub verify/content. Mounted at the root. */
  routes: Hono;
  /**
   * After each successful OPML fetch, a 304 included. Registers or renews rssCloud from
   * the head's `source:cloud`. Makes no request while the registration is fresh, or for a
   * list or feed that only private rivers use: a hub is a stranger, and would learn of it.
   */
  syncList(opmlUrl: string, head: Record<string, string>): Promise<void>;
  /** After each successful feed fetch, a 304 included. Prefers WebSub (hub and self) over rssCloud (`<cloud>`). */
  syncFeed(feedUrl: string, feed: FeedPush): Promise<void>;
  /** The resource is no longer tracked. Unsubscribes where the protocol allows it. */
  drop(resourceUrl: string): Promise<void>;
  /** Renews every registration close to expiry. Runs on a timer. */
  renewDue(): Promise<void>;
}

/** Shares `callbacks.pending` with the routes, which is how a verification finds its request. */
function createRegistrar(callbacks: CallbackDeps, config: Config): Registrar | undefined {
  if (!config.publicUrl) return undefined;
  const postForm = createPostForm(config);
  const rssCloud = new RssCloudClient(postForm, config.publicUrl);
  const webSub = new WebSubClient(postForm, config.publicUrl);
  return new Registrar({ ...callbacks, rssCloud, webSub });
}

/** Feeds remembered as already logged, so a list that keeps naming new feeds can't grow it. */
const MAX_REPORTED = 1_000;

/** What a feed wants, logging a cloud River cannot register once per feed, not every poll. */
function feedWants(log: (msg: string) => void) {
  const reported = new Set<string>();
  return (feedUrl: string, feed: FeedPush) => {
    const wanted = desiredForFeed(feedUrl, feed);
    if (!wanted && feed.cloud && !reported.has(feedUrl)) {
      if (reported.size >= MAX_REPORTED) reported.clear();
      reported.add(feedUrl);
      log(`push: ${feedUrl}: unsupported rssCloud protocol ${feed.cloud.protocol}`);
    }
    return wanted;
  };
}

/**
 * Without a public URL nobody can call River back, so nothing is registered. The poller
 * calls these after every fetch, so a failure is logged and never thrown.
 */
export function createPush(deps: PushDeps): Push {
  const callbacks: CallbackDeps = {
    subscriptions: deps.store.subscriptions,
    pending: new PendingVerifications(),
    log: deps.log,
    now: deps.now ?? (() => new Date()),
    onNotify: deps.onNotify,
    maxBodyBytes: deps.config.maxFeedBytes,
  };
  const registrar = createRegistrar(callbacks, deps.config);
  const wantedBy = feedWants(deps.log);
  const { visibility } = deps.store;
  const run = async (label: string, operation: (r: Registrar) => Promise<void>) => {
    if (!registrar) return;
    try {
      await operation(registrar);
    } catch (err) {
      deps.log(`push: ${label}: ${(err as Error).message}`);
    }
  };
  return {
    routes: new Hono().route('/', rssCloudRoutes(callbacks)).route('/', webSubRoutes(callbacks)),
    syncList: (url, head) =>
      run(url, (r) => r.sync(url, visibility.isPublic(url) ? desiredForList(url, head) : null)),
    syncFeed: (url, feed) =>
      run(url, (r) => r.sync(url, visibility.isPublic(url) ? wantedBy(url, feed) : null)),
    drop: (url) => run(url, (r) => r.drop(url)),
    renewDue: () => run('renewal', (r) => r.renewDue()),
  };
}
