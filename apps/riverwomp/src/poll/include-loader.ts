import type { IncludeCheck, IncludeRow } from '../db/includes.ts';
import { ACCEPT, fetchDocument, type FetchLimits } from '../fetch.ts';
import type { ListCopy } from '../db/store.ts';
import type { FetchResult, ParsedOpml } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';
import { conditionalRequest, readOpml, validators } from './fetched-document.ts';
import type { OpmlWomp } from './opmlwomp.ts';

/**
 * Fetches the documents one list refresh includes. Each include is fetched like a
 * list: same limits, conditional GET, HTML refused. One that fails keeps its last
 * good copy, so the rest of the list is still served, and so does one not read by
 * `deadline`. Nothing is written here: the refresh stores `checks` with the list.
 *
 * No include is asked for with RiverWomp's token, because whoever wrote the list chose it. One
 * that OpmlWomp says is not there, such as a list made private, loses its copy.
 */
export class IncludeLoader {
  readonly checks: IncludeCheck[] = [];
  private readonly ctx: PollContext & { opmlWomp: OpmlWomp };
  private readonly copy: ListCopy;
  private readonly stop: AbortSignal;
  private readonly deadline: AbortSignal;
  private readonly limits: FetchLimits;

  constructor(
    ctx: PollContext & { opmlWomp: OpmlWomp },
    refresh: { copy: ListCopy; stop: AbortSignal; deadline: AbortSignal },
  ) {
    this.ctx = ctx;
    this.copy = refresh.copy;
    this.stop = refresh.stop;
    this.deadline = refresh.deadline;
    this.limits = fetchLimits(ctx.config, AbortSignal.any([this.stop, this.deadline]));
  }

  async load(url: string): Promise<ParsedOpml | null> {
    if (this.stop.aborted) return null;
    const row = this.ctx.store.includes.get({ opmlUrl: this.copy.key, includeUrl: url });
    const result = await this.fetch(url, row);
    if (this.ctx.opmlWomp.saysMissing(result)) return this.missing(url);
    const document = readOpml(result, row?.opml);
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
  private async fetch(url: string, row: IncludeRow | undefined): Promise<FetchResult> {
    const stored = row?.opml ? row : undefined;
    const request = conditionalRequest(url, ACCEPT.opml, stored);
    const result = await fetchDocument(request, this.limits);
    if (result.kind !== 'error' || !this.deadline.aborted) return result;
    const seconds = this.ctx.config.listCheckMs / 1000;
    return { ...result, message: `not read within the list check's ${seconds} s` };
  }

  private missing(url: string): null {
    this.checks.push({ url, kind: 'missing', message: 'HTTP 404' });
    this.ctx.log(`list ${this.copy.address}: include ${url}: HTTP 404`);
    return null;
  }

  private fail(url: string, message: string, row: IncludeRow | undefined): ParsedOpml | null {
    this.checks.push({ url, kind: this.deadline.aborted ? 'unread' : 'error', message });
    const kept = row?.opml ? ', keeping its last good copy' : '';
    this.ctx.log(`list ${this.copy.address}: include ${url}: ${message}${kept}`);
    return row?.opml ?? null;
  }
}
