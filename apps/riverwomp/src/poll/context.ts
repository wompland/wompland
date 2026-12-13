import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { FetchLimits } from '../fetch.ts';
import { outboundFetchFor } from '../net/outbound.ts';
import type { Push } from '../push/index.ts';
import type { FeedRecord } from '../types.ts';
import type { Clock } from './clock.ts';

/** What every polling component shares. */
export interface PollContext {
  store: Store;
  config: Config;
  /** A feed gained new or changed items. The websocket broadcasts it as `updatedFeed`. */
  onFeedUpdated: (feed: FeedRecord) => void;
  push: Push;
  clock: Clock;
  log: (msg: string) => void;
}

/** Fetch limits whose requests also end when `stop` aborts. */
export function fetchLimits(config: Config, stop: AbortSignal): FetchLimits {
  const outbound = outboundFetchFor(config);
  return {
    outbound: (url, init) => outbound(url, { ...init, signal: abortEither(init?.signal, stop) }),
    userAgent: config.userAgent,
    timeoutMs: config.fetchTimeoutMs,
    maxBytes: config.maxFeedBytes,
  };
}

function abortEither(signal: AbortSignal | null | undefined, stop: AbortSignal) {
  return signal ? AbortSignal.any([signal, stop]) : stop;
}
