import { ANYONE, type FeedPollState } from '../db/store.ts';
import { ACCEPT, fetchDocument } from '../fetch.ts';
import { parseFeed } from '../parse/feed.ts';
import type { FeedPush, ParsedFeed } from '../types.ts';
import type { Background } from './background.ts';
import { fetchLimits, type PollContext } from './context.ts';
import { conditionalRequest, validators, type FetchedDocument } from './fetched-document.ts';
import { errorDelay, successDelay } from './schedule.ts';

/** Fetches one feed, stores its items, and announces it when anything changed. */
export class FeedChecker {
  private readonly ctx: PollContext;
  private readonly stop: AbortSignal;
  private readonly pushes: Background;

  /**
   * `stop` aborts the fetch in flight; nothing is recorded for an aborted one. Hubs are asked in
   * `pushes`, so that a slow one keeps nobody waiting for the posts.
   */
  constructor(ctx: PollContext, stop: AbortSignal, pushes: Background) {
    this.ctx = ctx;
    this.stop = stop;
    this.pushes = pushes;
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
    const storedAt = result.movedTo ? this.move(feedUrl, result.movedTo, parsed) : feedUrl;
    const changed = this.record(storedAt, parsed, result);
    if (changed > 0 || storedAt !== feedUrl) this.announce(storedAt);
    this.pushes.start(async () => {
      if (storedAt !== feedUrl) await this.ctx.push.drop(feedUrl);
      await this.syncPush(storedAt, parsed);
    });
  }

  /**
   * Trusted only once the new URL served a feed. Returns the URL the feed is kept under now.
   */
  private move(from: string, to: string, served: ParsedFeed): string {
    const guids = new Set(served.items.map((item) => item.guid));
    const target = this.ctx.store.feedAliases.move(from, to, guids);
    this.ctx.log(`feed ${from}: moved permanently to ${target}`);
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

  /** Spaces the next check for a registration that this one made. */
  private async syncPush(feedUrl: string, feed: FeedPush): Promise<void> {
    await this.ctx.push.syncFeed(feedUrl, feed);
    if (this.hasLivePush(feedUrl)) {
      this.ctx.store.feeds.setNextCheck(feedUrl, this.nextAfterSuccess(feedUrl).nextCheckAt);
    }
  }

  private unchanged({ feedUrl, push }: FeedPollState): void {
    this.ctx.store.feeds.recordNotModified(feedUrl, this.nextAfterSuccess(feedUrl));
    if (push) this.pushes.start(() => this.syncPush(feedUrl, push));
  }

  /** Push for a gone feed is released too: its hub or cloud has nothing left to send. */
  private gone(feedUrl: string): void {
    this.ctx.store.feeds.recordGone(feedUrl, this.ctx.clock.iso());
    this.pushes.start(() => this.ctx.push.drop(feedUrl));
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
