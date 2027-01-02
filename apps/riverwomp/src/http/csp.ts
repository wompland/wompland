import * as pages from '@wompland/pages';
import { pageCsp, type Csp } from '@wompland/pages';
import type { Context } from 'hono';

import type { ServerOrigin } from './origin.ts';

/** The embed page shows its snippets as text, so it needs only what every page does. */
export function embedCsp(_origin: ServerOrigin, issuer: string | undefined): Csp {
  return pageCsp(issuer);
}

/** The blogroll page loads only River's own module and stylesheet. */
export function blogrollCsp(origin: ServerOrigin, issuer: string | undefined): Csp {
  return { ...pageCsp(issuer), 'connect-src': `${connectSources(origin)} ${origin.socket}` };
}

/**
 * The river page loads only River's own module and stylesheet too, and opens no
 * socket. Posts show pictures from anywhere on https, and video and audio from
 * anywhere: Chrome upgrades an `http:` picture or medium to `https:` on an https
 * page, but blocks an `http:` medium that media-src does not list. Item bodies go
 * in through the `river` Trusted Types policy, so no other script can write markup.
 */
export function riverCsp(origin: ServerOrigin, issuer: string | undefined): Csp {
  return {
    ...pageCsp(issuer),
    ...pages.NO_SCRIPTED_MARKUP,
    'media-src': 'https: http:',
    'connect-src': connectSources(origin),
    'trusted-types': 'river',
  };
}

/** The page's own origin, plus APP_URL's when that differs. */
function connectSources(origin: ServerOrigin): string {
  return `'self' ${new URL(origin.base).origin}`;
}

/** Public pages are the same for everyone, so a cache may keep them. */
export function setPageHeaders(c: Context, csp: Csp): void {
  pages.setPageHeaders(c, csp);
  c.header('Cache-Control', 'no-cache');
}
