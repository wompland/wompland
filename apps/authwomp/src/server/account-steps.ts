import type { User } from '../core/account.ts';
import { DEFAULT_RETURN_TO, safeReturnTo } from '../core/return-to.ts';
import type { EmailLinkState } from '../ui/welcome.ts';
import type { AppDeps } from './app.ts';
import { missingSteps } from './profile.ts';

export const WELCOME_PATH = '/account/welcome';

/** Where a signed-in person goes next: `returnTo`, or the welcome page first while their account is missing something. */
export function continueAfterSignIn(deps: AppDeps, user: User, returnTo: string): string {
  return missingSteps(deps, user).length === 0 ? returnTo : welcomeUrl(returnTo);
}

export function welcomeUrl(continuation: string, emailLink?: EmailLinkState): string {
  const params = new URLSearchParams({ return_to: continuation });
  if (emailLink !== undefined) params.set('email_link', emailLink);
  return `${WELCOME_PATH}?${params.toString()}`;
}

/**
 * Where the welcome page continues to: a path on AuthWomp, never the welcome
 * page itself, so that a complete account always moves on.
 */
export function continuationOf(raw: string | undefined): string {
  const returnTo = safeReturnTo(raw);
  return returnTo.startsWith(WELCOME_PATH) ? DEFAULT_RETURN_TO : returnTo;
}
