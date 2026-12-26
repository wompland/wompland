import { openCopy } from '../db/private-lists.ts';
import type { ListCopy, MemberChange } from '../db/store.ts';
import type { OwnerId } from '../owner.ts';
import { flattenList, type FlatList } from '../parse/includes.ts';
import type { FetchResult, ParsedOpml } from '../types.ts';
import type { Background } from './background.ts';
import type { PollContext } from './context.ts';
import { readOpml, validators, type FetchedDocument } from './fetched-document.ts';
import { IncludeLoader } from './include-loader.ts';
import { ListReader } from './list-reader.ts';
import { OpmlWomp } from './opmlwomp.ts';

/**
 * Fetches one OPML list, then the lists it includes one at a time, and stores the
 * list once. Includes are fetched even when the list answers 304. An include still
 * unread when `listCheckMs` has passed keeps its last good copy.
 */
export class ListRefresher {
  private readonly ctx: PollContext;
  private readonly stop: AbortSignal;
  private readonly pushes: Background;
  private readonly opmlWomp: OpmlWomp;
  private readonly reader: ListReader;

  /**
   * `stop` aborts the fetches in flight; nothing is recorded for an aborted one. Hubs are asked in
   * `pushes`, so that a slow one keeps no new feed waiting.
   */
  constructor(ctx: PollContext, stop: AbortSignal, pushes: Background) {
    this.ctx = ctx;
    this.stop = stop;
    this.pushes = pushes;
    this.opmlWomp = new OpmlWomp(ctx, stop);
    this.reader = new ListReader(ctx, this.opmlWomp, stop);
  }

  /**
   * Returns the feed URLs that joined this list, which the caller should fetch now.
   * A list that its last river dropped while it was fetched is not written to.
   */
  async refresh(address: string): Promise<string[]> {
    const { store, clock } = this.ctx;
    const list = store.lists.get(address);
    if (!list) return [];
    const deadline = AbortSignal.timeout(this.ctx.config.listCheckMs);
    const answer = await this.reader.ask(list);
    if (this.stop.aborted) return [];
    switch (answer.kind) {
      case 'open':
        return this.keep(openCopy(address), answer.result, deadline);
      case 'private':
        return this.keepPrivate(answer.owner, { address, result: answer.result }, deadline);
      case 'missing':
        await this.closed(address, store.recordListMissing(address, clock.iso()));
        this.ctx.log(`list ${address}: not there, or not shared with RiverWomp`);
        return [];
      case 'unknown': {
        const failure = { message: answer.message, now: clock.iso() };
        await this.closed(address, store.recordListNotOpen(address, failure));
        this.ctx.log(`list ${address}: ${answer.message}`);
        return [];
      }
    }
  }

  /** Everyone else loses the list first, before its includes are read for its owner. */
  private async keepPrivate(
    owner: OwnerId,
    { address, result }: { address: string; result: FetchResult },
    deadline: AbortSignal,
  ): Promise<string[]> {
    const { copy, left } = this.ctx.store.keepPrivateFor(owner, address, this.ctx.clock.iso());
    await this.closed(address, left);
    return copy ? this.keep(copy, result, deadline) : [];
  }

  /** The list at an address is not there for everyone, so no hub may go on hearing of it. */
  private async closed(address: string, left: string[]): Promise<void> {
    await this.ctx.push.syncList(address, {});
    this.dropPush(left);
  }

  private async keep(
    copy: ListCopy,
    result: FetchResult,
    deadline: AbortSignal,
  ): Promise<string[]> {
    const { store, clock } = this.ctx;
    const list = store.lists.get(copy.key);
    if (!list) return [];
    const stored = list.entries && { head: list.head, entries: list.entries };
    const document = readOpml(result, stored);
    if (document instanceof Error) {
      this.fail(copy, document.message);
      return [];
    }
    const includes = new IncludeLoader(
      { ...this.ctx, opmlWomp: this.opmlWomp },
      { copy, stop: this.stop, deadline },
    );
    const flat = await flattenList({ url: copy.address, opml: document.opml }, (url) =>
      includes.load(url),
    );
    if (this.stop.aborted) return [];
    const change = store.recordListRefresh(
      {
        opmlUrl: copy.key,
        fetched: document.fetched && fetchedHead(document.opml, document.fetched),
        outlines: flat.outlines,
        includes: includes.checks,
      },
      clock.iso(),
    );
    if (!change) return [];
    // OpmlWomp itself says when a private list changes. The key names the owner: no hub may have it.
    if (copy.key === copy.address)
      this.pushes.start(() => this.ctx.push.syncList(copy.key, document.opml.head));
    this.report(copy, flat, change);
    return change.joined;
  }

  private report({ address }: ListCopy, flat: FlatList, change: MemberChange): void {
    const { log } = this.ctx;
    for (const { url, reason } of flat.skipped)
      log(`list ${address}: include ${url} skipped: ${reason}`);
    if (change.joined.length === 0 && change.left.length === 0) return;
    log(
      `list ${address}: ${flat.outlines.length} feeds, ${change.created} new, ${flat.included.length} includes`,
    );
    this.dropPush(change.left);
  }

  /** Drops push for the feeds that no list names any more. */
  private dropPush(feedUrls: string[]): void {
    const { store, push } = this.ctx;
    for (const feedUrl of feedUrls) {
      if (!store.subscriptions.isFollowed(feedUrl)) void push.drop(feedUrl);
    }
  }

  /** A failure for everyone is one for the private copies too, which are asked for first. */
  private fail({ key, address }: ListCopy, message: string): void {
    const { store, clock, log } = this.ctx;
    const failure = { message, now: clock.iso() };
    if (key === address) store.recordListFailure(address, failure);
    else store.lists.recordError(key, failure);
    log(`list ${address}: ${message}`);
  }
}

function fetchedHead(opml: ParsedOpml, fetched: FetchedDocument) {
  return { head: opml.head, entries: opml.entries, ...validators(fetched) };
}
