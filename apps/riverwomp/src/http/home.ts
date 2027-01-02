import { HOMEPAGE_CSP } from '@wompland/pages';
import type { MiddlewareHandler } from 'hono';

import { homePage } from '../ui/home.ts';
import type { SignIn } from './app.ts';
import { setPageHeaders } from './csp.ts';

/**
 * Answers `/` for anyone who is not signed in with a page that says what RiverWomp
 * is. Site owners land here from the link in RiverWomp's user agent. Everyone else
 * goes on to their rivers.
 */
export function homepage(signIn: Pick<SignIn, 'signedIn'>, userAgent: string): MiddlewareHandler {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    setPageHeaders(c, HOMEPAGE_CSP);
    return c.html(homePage(userAgent));
  };
}
