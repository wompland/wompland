import { NoWompTokensError, TokenRefusedError } from '@wompland/oidc-client';
import { describeNetworkError } from '@wompland/outbound';

import { readAnswer, requestHeaders, type FetchRequest } from '../fetch.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import type { FetchResult } from '../types.ts';
import { fetchLimits, type PollContext } from './context.ts';

/** Where OpmlWomp says whose private list it answers with. A public list has none. */
const OWNER_HEADER = 'Wompland-Owner';

/** What OpmlWomp says to RiverWomp itself about the list at an address. */
export type PrivateAnswer =
  | { kind: 'private'; owner: OwnerId; result: FetchResult }
  /** There is none, or it is not shared with RiverWomp. */
  | { kind: 'missing' }
  | { kind: 'public' }
  /** RiverWomp has no token to ask with, such as before an admin approves that it reads private lists. */
  | { kind: 'refused' }
  | { kind: 'failed'; message: string };

/**
 * OpmlWomp, where a private list can be shared with RiverWomp. RiverWomp's token goes only to the
 * origin in its settings, for the address that a river names, and never through a redirect.
 */
export class OpmlWomp {
  private readonly ctx: PollContext;
  private readonly stop: AbortSignal;

  constructor(ctx: PollContext, stop: AbortSignal) {
    this.ctx = ctx;
    this.stop = stop;
  }

  has(address: string): boolean {
    const origin = URL.parse(address)?.origin;
    return origin !== undefined && origin === this.ctx.config.opmlWompOrigin;
  }

  /**
   * Whether OpmlWomp itself said that a document is not there, also at the end of a redirect.
   * One that was public and is private now gets this answer, so a stored copy must not stay.
   */
  saysMissing(result: FetchResult): boolean {
    return result.kind === 'error' && result.status === 404 && this.has(result.answeredBy ?? '');
  }

  /** Asks for the list with RiverWomp's own token. */
  async ask(request: FetchRequest): Promise<PrivateAnswer> {
    const { askOpmlWomp, config } = this.ctx;
    if (askOpmlWomp === undefined || !this.has(request.url)) return { kind: 'refused' };
    const { pathname, search } = new URL(request.url);
    const limits = fetchLimits(config, this.stop);
    try {
      const response = await askOpmlWomp(pathname + search, {
        headers: requestHeaders(request, limits.userAgent),
        signal: AbortSignal.any([AbortSignal.timeout(limits.timeoutMs), this.stop]),
      });
      const owner = response.headers.get(OWNER_HEADER);
      if (owner !== null) {
        const result = await readAnswer(response, request, limits.maxBytes);
        return { kind: 'private', owner: ownerId(owner), result };
      }
      await response.body?.cancel();
      if (response.ok || response.status === 304) return { kind: 'public' };
      if (response.status === 404) return { kind: 'missing' };
      return { kind: 'failed', message: `HTTP ${response.status}` };
    } catch (error) {
      // No list can be shared with RiverWomp here, so what everyone gets is all there is.
      if (error instanceof NoWompTokensError) return { kind: 'public' };
      if (error instanceof TokenRefusedError) return { kind: 'refused' };
      return { kind: 'failed', message: describeNetworkError(error) };
    }
  }
}
