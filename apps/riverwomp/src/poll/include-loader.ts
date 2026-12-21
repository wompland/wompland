import type { IncludeCheck, IncludeRow } from '../db/includes.ts';
import { ACCEPT, fetchDocument, type FetchLimits } from '../fetch.ts';
import type { ParsedOpml } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';
import { conditionalRequest, readOpml, validators } from './fetched-document.ts';

/**
 * Fetches the documents one list refresh includes. Each include is fetched like a
 * list: same limits, conditional GET, HTML refused. One that fails keeps its last
 * good copy, so the rest of the list is still served, and so does one not read by
 * `deadline`. Nothing is written here: the refresh stores `checks` with the list.
 */
export class IncludeLoader {
  readonly checks: IncludeCheck[] = [];
  private readonly ctx: PollContext;
  private readonly opmlUrl: string;
  private readonly stop: AbortSignal;
  private readonly deadline: AbortSignal;
  private readonly limits: FetchLimits;

  constructor(
    ctx: PollContext,
    opmlUrl: string,
    signals: { stop: AbortSignal; deadline: AbortSignal },
  ) {
    this.ctx = ctx;
    this.opmlUrl = opmlUrl;
    this.stop = signals.stop;
    this.deadline = signals.deadline;
    this.limits = fetchLimits(ctx.config, AbortSignal.any([this.stop, this.deadline]));
  }

  async load(url: string): Promise<ParsedOpml | null> {
    if (this.stop.aborted) return null;
    const row = this.ctx.store.includes.get({ opmlUrl: this.opmlUrl, includeUrl: url });
    const document = readOpml(await this.fetch(url, row), row?.opml);
    if (document instanceof Error) return this.fail(url, document.message, row);
    const { opml, fetched } = document;
    this.checks.push(
      fetched
        ? { url, kind: 'fetched', opml, ...validators(fetched) }
        : { url, kind: 'not-modified' },
    );
    return opml;
  }

  /** A fetch the deadline cut short says so, rather than that it timed out. */
  private async fetch(url: string, row: IncludeRow | undefined) {
    const stored = row?.opml ? row : undefined;
    const request = conditionalRequest(url, ACCEPT.opml, stored);
    const result = await fetchDocument(request, this.limits);
    if (result.kind !== 'error' || !this.deadline.aborted) return result;
    const seconds = this.ctx.config.listCheckMs / 1000;
    return { ...result, message: `not read within the list check's ${seconds} s` };
  }

  private fail(url: string, message: string, row: IncludeRow | undefined): ParsedOpml | null {
    this.checks.push({ url, kind: this.deadline.aborted ? 'unread' : 'error', message });
    const kept = row?.opml ? ', keeping its last good copy' : '';
    this.ctx.log(`list ${this.opmlUrl}: include ${url}: ${message}${kept}`);
    return row?.opml ?? null;
  }
}
