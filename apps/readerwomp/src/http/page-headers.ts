import * as pages from '@wompland/pages';
import type { Csp } from '@wompland/pages';
import type { Context } from 'hono';

export const HOMEPAGE_CSP: Csp = { ...pages.HOMEPAGE_CSP, ...pages.NO_SCRIPTED_MARKUP };

export function pageCsp(issuer: string): Csp {
  return { ...pages.pageCsp(issuer), ...pages.NO_SCRIPTED_MARKUP };
}

/**
 * The reader shows posts, which are markup of strangers. They can have pictures from anywhere on
 * https, and video and audio from anywhere: Chrome upgrades an `http:` picture or medium to
 * `https:` on an https page, but blocks an `http:` medium that media-src does not list. An opened
 * post goes in through the `reader` Trusted Types policy, so no other script can write markup.
 */
export function readerCsp(issuer: string): Csp {
  return { ...pageCsp(issuer), 'media-src': 'https: http:', 'trusted-types': 'reader' };
}

export function setPageHeaders(c: Context, csp: Csp): void {
  pages.setPageHeaders(c, csp);
  // The sites that posts link to and load pictures from learn nothing. Forms still say their origin.
  c.header('Referrer-Policy', 'same-origin');
}
