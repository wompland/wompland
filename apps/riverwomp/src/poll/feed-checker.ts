import type { FeedPollState } from '../db/store.ts';
import { ACCEPT, fetchDocument } from '../fetch.ts';
import { parseFeed } from '../parse/feed.ts';
import type { ParsedFeed } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';
import { conditionalRequest, validators, type FetchedDocument } from './fetched-document.ts';
import { errorDelay, successDelay } from './schedule.ts';

/** Fetches one feed, stores its items, and announces it when anything changed. */
export class FeedChecker {
  private readonly ctx: PollContext;
  private readonly stop: AbortSignal;

  /** `stop` aborts the fetch in flight; nothing is recorded for an aborted one. */
  constructor(ctx: PollContext, stop: AbortSignal) {
    this.ctx = ctx;
    this.stop = stop;
  }

  async check(feedUrl: string): Promise<void> {
    const state = this.ctx.store.feeds.pollState(feedUrl);
    if (!state) return;
    const result = await fetchDocument(
      conditionalRequest(feedUrl, ACCEPT.feed, state.fetched ? state : undefined),
      fetchLimits(this.ctx.config, this.stop),
    );
    if (this.stop.aborted) return;
    if (result.kind === 'not-modified') return this.unchanged(state);
    if (result.kind === 'gone') return this.gone(feedUrl);
    if (result.kind === 'error') {
      this.fail(state, result.message, result.retryAfterMs);
      return;
    }
    const parsed = tryParse(result);
    if (parsed instanceof Error) {
      this.fail(state, `Unparseable feed: ${parsed.message}`);
      return;
    }
    await this.store(feedUrl, parsed, result);
  }

  private async store(feedUrl: string, feed: ParsedFeed, result: FetchedDocument): Promise<void> {
    const { store, push, clock, config } = this.ctx;
    const meta = {
      ...this.nextAfterSuccess(feedUrl),
      ...validators(result),
      oldestAllowed: clock.iso(-config.itemTtlMs),
    };
    const changed = store.feeds.recordFetched(feedUrl, feed, meta);
    if (changed > 0) this.announce(feedUrl);
    await push.syncFeed(feedUrl, feed);
    if (this.hasLivePush(feedUrl)) {
      store.feeds.setNextCheck(feedUrl, this.nextAfterSuccess(feedUrl).nextCheckAt);
    }
  }

  /** Syncs first, so the next check is spaced for a registration this one made. */
  private async unchanged(state: FeedPollState): Promise<void> {
    if (state.push) await this.ctx.push.syncFeed(state.feedUrl, state.push);
    const next = this.nextAfterSuccess(state.feedUrl);
    this.ctx.store.feeds.recordNotModified(state.feedUrl, next);
  }

  /** Push for a gone feed is released too: its hub or cloud has nothing left to send. */
  private async gone(feedUrl: string): Promise<void> {
    this.ctx.store.feeds.recordGone(feedUrl, this.ctx.clock.iso());
    await this.ctx.push.drop(feedUrl);
  }

  private announce(feedUrl: string): void {
    const record = this.ctx.store.feeds.get(feedUrl);
    if (record) this.ctx.onFeedUpdated(record);
  }

  private fail(state: FeedPollState, message: string, retryAfterMs?: number): void {
    const delay = errorDelay(this.ctx.config, state.ctConsecutiveErrors, retryAfterMs);
    this.ctx.store.feeds.recordError(state.feedUrl, {
      message,
      now: this.ctx.clock.iso(),
      nextCheckAt: this.ctx.clock.iso(delay),
    });
  }

  private nextAfterSuccess(feedUrl: string): { now: string; nextCheckAt: string } {
    const delay = successDelay(this.ctx.config, this.hasLivePush(feedUrl));
    return { now: this.ctx.clock.iso(), nextCheckAt: this.ctx.clock.iso(delay) };
  }

  private hasLivePush(feedUrl: string): boolean {
    return this.ctx.store.subscriptions.isLive(feedUrl, this.ctx.clock.iso());
  }
}

function tryParse(result: FetchedDocument): ParsedFeed | Error {
  const source = { contentType: result.contentType, baseUrl: result.finalUrl };
  try {
    return parseFeed(
      result.body,
      result.linkHeader ? { ...source, linkHeader: result.linkHeader } : source,
    );
  } catch (err) {
    return err as Error;
  }
}
