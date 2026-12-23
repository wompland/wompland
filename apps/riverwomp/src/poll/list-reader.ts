import type { ListRow } from '../db/store.ts';
import { ACCEPT, fetchDocument } from '../fetch.ts';
import type { OwnerId } from '../owner.ts';
import type { FetchResult } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';
import { conditionalRequest } from './fetched-document.ts';
import type { OpmlWomp } from './opmlwomp.ts';

/** What came of asking for the list at an address. */
export type ListAnswer =
  /** What everyone gets there, a failure included. */
  | { kind: 'open'; result: FetchResult }
  /** A private list that is shared with RiverWomp, for `owner` alone. */
  | { kind: 'private'; owner: OwnerId; result: FetchResult }
  /** OpmlWomp has no list there that RiverWomp may read. */
  | { kind: 'missing' }
  /** Everyone gets a 404 there, and RiverWomp could not find out whether it may read more. */
  | { kind: 'unknown'; message: string };

const NOT_ALLOWED = 'RiverWomp cannot read private lists now';

/**
 * Asks for a list as everyone does, without a token, and with RiverWomp's own token only when
 * OpmlWomp then says that there is none. So a public list never waits for a token or needs one.
 * A list that is known to be private is asked for with the token first.
 */
export class ListReader {
  private readonly ctx: PollContext;
  private readonly opmlWomp: OpmlWomp;
  private readonly stop: AbortSignal;

  constructor(ctx: PollContext, opmlWomp: OpmlWomp, stop: AbortSignal) {
    this.ctx = ctx;
    this.opmlWomp = opmlWomp;
    this.stop = stop;
  }

  async ask(list: ListRow): Promise<ListAnswer> {
    const privateCopies = this.privateCopiesOf(list.opmlUrl);
    if (privateCopies.length > 0) return this.askForPrivate(list, privateCopies);
    const result = await this.askOpenly(list);
    if (!this.opmlWomp.saysMissing(result)) return { kind: 'open', result };
    const answer = await this.askWithToken(list.opmlUrl);
    if (answer.kind === 'private' || answer.kind === 'missing') return answer;
    if (answer.kind === 'refused') return { kind: 'missing' };
    // It was made public between the two questions, which the next check finds out.
    if (answer.kind === 'public') return { kind: 'unknown', message: 'HTTP 404' };
    return { kind: 'unknown', message: answer.message };
  }

  /** It may have been made public, also while RiverWomp has no token. */
  private async askForPrivate(list: ListRow, copies: ListRow[]): Promise<ListAnswer> {
    const current = copies.find((copy) => copy.whenFetched !== null);
    const answer = await this.askWithToken(list.opmlUrl, current);
    if (answer.kind === 'private' || answer.kind === 'missing') return answer;
    const result = await this.askOpenly(list);
    if (!this.opmlWomp.saysMissing(result)) return { kind: 'open', result };
    return {
      kind: 'unknown',
      message: answer.kind === 'failed' ? answer.message : NOT_ALLOWED,
    };
  }

  private askWithToken(address: string, copy?: ListRow) {
    return this.opmlWomp.ask(conditionalRequest(address, ACCEPT.opml, copy && storedIn(copy)));
  }

  private askOpenly(list: ListRow): Promise<FetchResult> {
    return fetchDocument(
      conditionalRequest(list.opmlUrl, ACCEPT.opml, storedIn(list)),
      fetchLimits(this.ctx.config, this.stop),
    );
  }

  private privateCopiesOf(address: string): ListRow[] {
    const { privateLists, lists } = this.ctx.store;
    return privateLists
      .copiesOf(address)
      .map(({ key }) => lists.get(key))
      .filter((copy) => copy !== undefined);
  }
}

/**
 * Validators are only sent once the list's outlines are stored too, because its
 * includes are read from them.
 */
const storedIn = (list: ListRow): ListRow | undefined =>
  list.whenFetched !== null && list.entries !== null ? list : undefined;
