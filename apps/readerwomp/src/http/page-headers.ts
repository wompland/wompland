import type { Context } from 'hono';

const BASE = [
  "default-src 'none'",
  "manifest-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "require-trusted-types-for 'script'",
];
/** No script on the page can write markup. */
const NO_MARKUP = "trusted-types 'none'";

/** The homepage runs no scripts and has no form. */
export const HOMEPAGE_CSP = [...BASE, NO_MARKUP, "form-action 'none'", "img-src 'self'"].join('; ');

/**
 * What the other pages need: the app menu's script, which asks who is signed in and shows
 * each womp's logo from that womp; and the sign-out form, which goes on to AuthWomp at `issuer`.
 */
export function pageCsp(issuer: string): string {
  return [...withAppMenu(issuer), NO_MARKUP].join('; ');
}

/**
 * The reader shows posts, which are markup of strangers. They can have pictures from anywhere on
 * https, and video and audio from anywhere: Chrome upgrades an `http:` picture or medium to
 * `https:` on an https page, but blocks an `http:` medium that media-src does not list. An opened
 * post goes in through the `reader` Trusted Types policy, so no other script can write markup.
 */
export function readerCsp(issuer: string): string {
  return [...withAppMenu(issuer), 'media-src https: http:', 'trusted-types reader'].join('; ');
}

function withAppMenu(issuer: string): string[] {
  return [
    ...BASE,
    `form-action 'self' ${new URL(issuer).origin}`,
    "script-src 'self'",
    "connect-src 'self'",
    "img-src 'self' https:",
  ];
}

export function setPageHeaders(c: Context, csp: string): void {
  c.header('Content-Security-Policy', csp);
  c.header('X-Content-Type-Options', 'nosniff');
  // The sites that posts link to and load pictures from learn nothing. Forms still say their origin.
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', 'private, no-cache');
}
