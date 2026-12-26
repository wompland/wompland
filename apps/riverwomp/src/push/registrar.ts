import type { Subscription } from '../types.ts';
import { sameTarget, type Outcome, type Subscriptions } from './context.ts';
import type { Wanted } from './desired.ts';
import type { PendingVerifications } from './pending.ts';
import { isDue } from './renewal.ts';
import { RSSCLOUD_LEASE_MS, type RssCloudClient } from './rsscloud.ts';
import { newSecret, type WebSubClient } from './websub.ts';

export interface RegistrarDeps {
  subscriptions: Subscriptions;
  pending: PendingVerifications;
  log: (msg: string) => void;
  now: () => Date;
  rssCloud: RssCloudClient;
  webSub: WebSubClient;
}

function newSubscription(resourceUrl: string, wanted: Wanted): Subscription {
  const { protocol, endpoint, topic } = wanted;
  return {
    resourceUrl,
    protocol,
    endpoint,
    topic,
    secret: protocol === 'websub' ? newSecret() : '',
    whenConfirmed: null,
    expiresAt: null,
    lastAttemptAt: null,
    lastError: null,
  };
}

/** Moves each stored subscription toward what its list or feed last asked for. */
export class Registrar {
  private readonly deps: RegistrarDeps;

  constructor(deps: RegistrarDeps) {
    this.deps = deps;
  }

  async sync(resourceUrl: string, wanted: Wanted | null): Promise<void> {
    const current = this.deps.subscriptions.get(resourceUrl);
    if (!wanted) return this.release(current);
    if (!current || !sameTarget(current, wanted))
      await this.replace(current, newSubscription(resourceUrl, wanted));
    await this.renew(resourceUrl);
  }

  async drop(resourceUrl: string): Promise<void> {
    await this.release(this.deps.subscriptions.get(resourceUrl));
  }

  /**
   * A push-backed feed is polled rarely, so `sync` may not come round in time. The timer
   * both renews confirmed registrations and retries the ones not confirmed yet.
   */
  async renewDue(): Promise<void> {
    for (const { resourceUrl } of this.deps.subscriptions.all()) {
      await this.renew(resourceUrl);
    }
  }

  /**
   * Reads the row again: the caller may have waited, and by the time it gets here a sync
   * may have changed the row or a drop removed it. The attempt is stored before the
   * request, so a sync that arrives meanwhile does not ask a second time.
   */
  private async renew(resourceUrl: string): Promise<void> {
    const sub = this.deps.subscriptions.get(resourceUrl);
    const now = this.deps.now();
    if (!sub || !isDue(sub, now)) return;
    const attempted = { ...sub, lastAttemptAt: now.toISOString() };
    this.deps.subscriptions.put(attempted);
    this.record(attempted, await this.register(attempted));
  }

  /** The new row is stored first, so the old hub's unsubscribe check sees the change. */
  private async replace(current: Subscription | undefined, next: Subscription) {
    this.deps.subscriptions.put(next);
    this.deps.pending.clear(next.resourceUrl);
    if (current) await this.unsubscribe(current);
  }

  /** The row goes first: a hub may verify the unsubscribe before it answers the request. */
  private async release(current: Subscription | undefined): Promise<void> {
    if (!current) return;
    this.deps.subscriptions.delete(current.resourceUrl);
    this.deps.pending.clear(current.resourceUrl);
    await this.unsubscribe(current);
  }

  /** rssCloud has no unsubscribe: its registrations lapse on their own. */
  private async unsubscribe(sub: Subscription): Promise<void> {
    if (sub.protocol !== 'websub') return;
    const outcome = await this.deps.webSub.unsubscribe(sub);
    if (!outcome.ok) this.logFailure('unsubscribe', sub, outcome.error);
  }

  private register(sub: Subscription): Promise<Outcome> {
    return sub.protocol === 'websub' ? this.subscribe(sub) : this.registerAtCloud(sub);
  }

  /** A cloud server sends its challenge before it answers, so nothing is pending after that. */
  private async registerAtCloud(sub: Subscription): Promise<Outcome> {
    this.deps.pending.start(sub.resourceUrl, this.deps.now());
    const outcome = await this.deps.rssCloud.register(sub);
    const current = this.deps.subscriptions.get(sub.resourceUrl);
    // Another registration may have taken its place meanwhile, with a verification of its own.
    if (!current || sameTarget(current, sub)) this.deps.pending.clear(sub.resourceUrl);
    return outcome;
  }

  /** Pending from before the request: a hub may verify before it answers. */
  private async subscribe(sub: Subscription): Promise<Outcome> {
    this.deps.pending.start(sub.resourceUrl, this.deps.now());
    const outcome = await this.deps.webSub.subscribe(sub);
    if (!outcome.ok) this.deps.pending.clear(sub.resourceUrl);
    return outcome;
  }

  /** Re-reads the row: a drop or a hub's verification GET may have landed meanwhile. */
  private record(attempted: Subscription, outcome: Outcome): void {
    const current = this.deps.subscriptions.get(attempted.resourceUrl);
    if (!current || !sameTarget(current, attempted)) return;
    if (!outcome.ok) {
      this.logFailure('register', current, outcome.error);
      this.deps.subscriptions.put({ ...current, lastError: outcome.error });
    } else if (current.protocol === 'rsscloud') {
      this.deps.subscriptions.put(this.confirmed(current));
    }
  }

  private confirmed(sub: Subscription): Subscription {
    const now = this.deps.now().getTime();
    return {
      ...sub,
      whenConfirmed: new Date(now).toISOString(),
      expiresAt: new Date(now + RSSCLOUD_LEASE_MS).toISOString(),
      lastError: null,
    };
  }

  private logFailure(action: string, sub: Subscription, error: string): void {
    this.deps.log(
      `push: ${sub.protocol} ${action} ${sub.resourceUrl} at ${sub.endpoint}: ${error}`,
    );
  }
}
