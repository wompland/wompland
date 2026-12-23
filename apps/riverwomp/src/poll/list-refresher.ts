import type { ListRow, MemberChange } from '../db/store.ts';
import { ACCEPT, fetchDocument } from '../fetch.ts';
import { flattenList, type FlatList } from '../parse/includes.ts';
import type { ParsedOpml } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';
import {
  conditionalRequest,
  readOpml,
  validators,
  type FetchedDocument,
  type OpmlDocument,
} from './fetched-document.ts';
import { IncludeLoader } from './include-loader.ts';

/**
 * Fetches one OPML list, then the lists it includes one at a time, and stores the
 * list once. Includes are fetched even when the list answers 304. An include still
 * unread when `listCheckMs` has passed keeps its last good copy.
 */
export class ListRefresher {
  private readonly ctx: PollContext;
  private readonly stop: AbortSignal;

  /** `stop` aborts the fetches in flight; nothing is recorded for an aborted one. */
  constructor(ctx: PollContext, stop: AbortSignal) {
    this.ctx = ctx;
    this.stop = stop;
  }

  /**
   * Returns the feed URLs that joined this list, which the caller should fetch now.
   * A list that its last river dropped while it was fetched is not written to.
   */
  async refresh(opmlUrl: string): Promise<string[]> {
    const list = this.ctx.store.lists.get(opmlUrl);
    if (!list) return [];
    const deadline = AbortSignal.timeout(this.ctx.config.listCheckMs);
    const document = await this.fetchList(list);
    if (!document) return [];
    const includes = new IncludeLoader(this.ctx, opmlUrl, { stop: this.stop, deadline });
    const flat = await flattenList({ url: opmlUrl, opml: document.opml }, (url) =>
      includes.load(url),
    );
    if (this.stop.aborted) return [];
    const change = this.ctx.store.recordListRefresh(
      {
        opmlUrl,
        fetched: document.fetched && fetchedHead(document.opml, document.fetched),
        outlines: flat.outlines,
        includes: includes.checks,
      },
      this.ctx.clock.iso(),
    );
    if (!change) return [];
    await this.ctx.push.syncList(opmlUrl, document.opml.head);
    this.report(opmlUrl, flat, change);
    return change.joined;
  }

  /**
   * Validators are only sent once the list's outlines are stored too, because its
   * includes are read from them.
   */
  private async fetchList(list: ListRow): Promise<OpmlDocument | undefined> {
    const stored = list.whenFetched !== null && list.entries !== null;
    const result = await fetchDocument(
      conditionalRequest(list.opmlUrl, ACCEPT.opml, stored ? list : undefined),
      fetchLimits(this.ctx.config, this.stop),
    );
    if (this.stop.aborted) return undefined;
    const copy = list.entries && { head: list.head, entries: list.entries };
    const document = readOpml(result, copy);
    return document instanceof Error ? this.fail(list.opmlUrl, document.message) : document;
  }

  /** Logs skipped includes and changed members, and drops push for feeds no public list names. */
  private report(opmlUrl: string, flat: FlatList, change: MemberChange): void {
    const { store, push, log } = this.ctx;
    for (const { url, reason } of flat.skipped)
      log(`list ${opmlUrl}: include ${url} skipped: ${reason}`);
    if (change.joined.length === 0 && change.left.length === 0) return;
    log(
      `list ${opmlUrl}: ${flat.outlines.length} feeds, ${change.created} new, ${flat.included.length} includes`,
    );
    for (const feedUrl of change.left) {
      if (!store.visibility.isPublic(feedUrl)) void push.drop(feedUrl);
    }
  }

  private fail(opmlUrl: string, message: string): undefined {
    this.ctx.store.lists.recordError(opmlUrl, { message, now: this.ctx.clock.iso() });
    this.ctx.log(`list ${opmlUrl}: ${message}`);
    return undefined;
  }
}

function fetchedHead(opml: ParsedOpml, fetched: FetchedDocument) {
  return { head: opml.head, entries: opml.entries, ...validators(fetched) };
}
