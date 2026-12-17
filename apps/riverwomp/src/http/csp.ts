import type { Context } from 'hono';

import type { ServerOrigin } from './origin.ts';

const BASE = [
  "default-src 'none'",
  "manifest-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
];

/**
 * What the header's app menu needs on every page but the homepage: its script,
 * which asks who is signed in; each womp's logo, from that womp; and the sign-out
 * form, which goes on to the sign-in service at `issuer`.
 */
function appMenu(issuer: string | undefined): string[] {
  const formTargets = issuer === undefined ? [] : [new URL(issuer).origin];
  return [
    ...BASE,
    ['form-action', "'self'", ...formTargets].join(' '),
    "script-src 'self'",
    "img-src 'self' https:",
  ];
}

/** A page with nothing but the app menu, such as the pages behind sign-in. */
export function pageCsp(issuer: string | undefined): string {
  return [...appMenu(issuer), "connect-src 'self'"].join('; ');
}

/** The embed page shows its snippets as text, so it needs only what every page does. */
export function embedCsp(_origin: ServerOrigin, issuer: string | undefined): string {
  return pageCsp(issuer);
}

/** The homepage runs no scripts and has no form. */
export const PLAIN_CSP = [...BASE, "form-action 'none'", "img-src 'self'"].join('; ');

/** The blogroll page loads only River's own module and stylesheet. */
export function blogrollCsp(origin: ServerOrigin, issuer: string | undefined): string {
  return [...appMenu(issuer), connectSrc(origin)].join('; ');
}

/**
 * The river page loads only River's own module and stylesheet too, and opens no
 * socket. Posts show pictures from anywhere on https, and video and audio from
 * anywhere: Chrome upgrades an `http:` picture or medium to `https:` on an https
 * page, but blocks an `http:` medium that media-src does not list. Item bodies go
 * in through the `river` Trusted Types policy, so no other script can write markup.
 */
export function riverCsp(origin: ServerOrigin, issuer: string | undefined): string {
  return [
    ...appMenu(issuer),
    'media-src https: http:',
    `connect-src 'self' ${new URL(origin.base).origin}`,
    "require-trusted-types-for 'script'",
    'trusted-types river',
  ].join('; ');
}

/** The page's own origin, plus APP_URL's when that differs. */
function connectSrc(origin: ServerOrigin): string {
  return `connect-src 'self' ${new URL(origin.base).origin} ${origin.socket}`;
}

export function setPageHeaders(c: Context, csp: string): void {
  c.header('Content-Security-Policy', csp);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'no-cache');
}
