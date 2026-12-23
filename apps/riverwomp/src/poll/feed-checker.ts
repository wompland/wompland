import { ANYONE, type FeedPollState } from '../db/store.ts';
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
    const storedAt = result.movedTo ? await this.move(feedUrl, result.movedTo, parsed) : feedUrl;
    const changed = this.record(storedAt, parsed, result);
    if (changed > 0 || storedAt !== feedUrl) this.announce(storedAt);
    await this.syncPush(storedAt, parsed);
  }

  /**
   * Trusted only once the new URL served a feed. The old URL's push registration is
   * released, and the sync after this fetch registers the new one. Returns the URL the
   * feed is kept under now.
   */
  private async move(from: string, to: string, served: ParsedFeed): Promise<string> {
    const guids = new Set(served.items.map((item) => item.guid));
    const target = this.ctx.store.feedAliases.move(from, to, guids);
    this.ctx.log(`feed ${from}: moved permanently to ${target}`);
    await this.ctx.push.drop(from);
    return target;
  }

  /** Returns how many items were new or changed. */
  private record(feedUrl: string, feed: ParsedFeed, result: FetchedDocument): number {
    const { clock, config } = this.ctx;
    const meta = {
      ...this.nextAfterSuccess(feedUrl),
      ...validators(result),
      oldestAllowed: clock.iso(-config.itemTtlMs),
    };
    return this.ctx.store.feeds.recordFetched(feedUrl, feed, meta);
  }

  private async syncPush(feedUrl: string, feed: ParsedFeed): Promise<void> {
    await this.ctx.push.syncFeed(feedUrl, feed);
    if (this.hasLivePush(feedUrl)) {
      this.ctx.store.feeds.setNextCheck(feedUrl, this.nextAfterSuccess(feedUrl).nextCheckAt);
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

  /** To every open page, whoever has it open, so only when anyone may see the feed. */
  private announce(feedUrl: string): void {
    const { visibility, feeds } = this.ctx.store;
    const record = visibility.visibleFeed(feedUrl, ANYONE) && feeds.get(feedUrl);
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
