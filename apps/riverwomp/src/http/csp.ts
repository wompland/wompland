import type { Context } from 'hono';

import type { ServerOrigin } from './origin.ts';

const COMMON = [
  "default-src 'none'",
  "manifest-src 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
];

/** The index page runs no scripts. */
export const PLAIN_CSP = [
  ...COMMON,
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
].join('; ');

/** The blogroll page loads only River's own module and stylesheet. */
export function blogrollCsp(origin: ServerOrigin): string {
  return [
    ...COMMON,
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    connectSrc(origin),
  ].join('; ');
}

/**
 * The river page loads only River's own module and stylesheet too, and opens no
 * socket. Posts show pictures from anywhere on https, and video and audio from
 * anywhere: Chrome upgrades an `http:` picture or medium to `https:` on an https
 * page, but blocks an `http:` medium that media-src does not list. Item bodies go
 * in through the `river` Trusted Types policy, so no other script can write markup.
 */
export function riverCsp(origin: ServerOrigin): string {
  return [
    ...COMMON,
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' https:",
    'media-src https: http:',
    `connect-src 'self' ${new URL(origin.base).origin}`,
    "require-trusted-types-for 'script'",
    'trusted-types river',
  ].join('; ');
}

/** The page's own origin, plus PUBLIC_URL's when that differs. */
function connectSrc(origin: ServerOrigin): string {
  return `connect-src 'self' ${new URL(origin.base).origin} ${origin.socket}`;
}

export function setPageHeaders(c: Context, csp: string): void {
  c.header('Content-Security-Policy', csp);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'no-cache');
}
