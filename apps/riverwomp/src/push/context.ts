import type { Store } from '../db/store.ts';
import type { Subscription } from '../types.ts';
import type { PendingVerifications } from './pending.ts';

export type Subscriptions = Store['subscriptions'];

/** How a request to a cloud server or hub ended. */
export type Outcome = { ok: true; body: string } | { ok: false; error: string };

/** What the callback routes need. They answer even when registration is off. */
export interface CallbackDeps {
  subscriptions: Subscriptions;
  /** The WebSub subscribe requests a hub may still verify. */
  pending: PendingVerifications;
  log: (msg: string) => void;
  now: () => Date;
  onNotify: (resourceUrl: string) => void;
  maxBodyBytes: number;
}

type Target = Pick<Subscription, 'protocol' | 'endpoint' | 'topic'>;

/** True when both name the same registration: protocol, endpoint and topic. */
export function sameTarget(a: Target, b: Target): boolean {
  return a.protocol === b.protocol && a.endpoint === b.endpoint && a.topic === b.topic;
}
