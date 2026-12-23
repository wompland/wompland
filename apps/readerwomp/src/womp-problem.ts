import { TokenRefusedError } from '@wompland/oidc-client';

/**
 * Why another womp did not answer a call for a person, whichever womp it is:
 * - `disconnected`: the connection is over, so the person has to connect again.
 * - `not-allowed`: an admin of AuthWomp has not approved this, or no longer does.
 * - `unavailable`: the womp or AuthWomp gave no answer that ReaderWomp can use.
 */
export type WompProblem = 'disconnected' | 'not-allowed' | 'unavailable';

/** What AuthWomp answers when the app or the person may not have the token. The rest is a failure. */
const NOT_ALLOWED = ['invalid_scope', 'invalid_target', 'unauthorized_client'];

/** What a call that threw `error`, instead of answering, says about the womp. */
export function problemOfFailedCall(error: unknown): WompProblem {
  if (!(error instanceof TokenRefusedError)) return 'unavailable';
  if (error.code === 'invalid_grant') return 'disconnected';
  return NOT_ALLOWED.includes(error.code) ? 'not-allowed' : 'unavailable';
}
