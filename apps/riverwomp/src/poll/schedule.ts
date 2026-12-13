export interface PollIntervals {
  feedPollMs: number;
  pushedFeedPollMs: number;
  maxBackoffMs: number;
}

/** Spreads checks by ±10% so feeds added together don't stay in lockstep. */
export function jitter(ms: number, random: () => number = Math.random): number {
  return Math.round(ms * (0.9 + random() * 0.2));
}

/** Delay before the next check of a feed that answered. Push-backed feeds poll rarely. */
export function successDelay(intervals: PollIntervals, hasLivePush: boolean): number {
  return jitter(hasLivePush ? intervals.pushedFeedPollMs : intervals.feedPollMs);
}

/**
 * Exponential backoff from the poll interval, capped. A server's `Retry-After` is
 * honoured when it asks for longer, up to the same cap, and is never jittered earlier.
 */
export function errorDelay(
  intervals: PollIntervals,
  consecutiveErrors: number,
  retryAfterMs = 0,
): number {
  const backoff = jitter(
    Math.min(intervals.feedPollMs * 2 ** consecutiveErrors, intervals.maxBackoffMs),
  );
  return Math.max(backoff, Math.min(retryAfterMs, intervals.maxBackoffMs));
}
