import type { Context } from 'hono';

const BASE = [
  "default-src 'none'",
  "manifest-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
];

/** The homepage runs no scripts and has no form. */
export const HOMEPAGE_CSP = [...BASE, "form-action 'none'", "img-src 'self'"].join('; ');

/**
 * What the other pages need: their scripts; the app menu, which asks who is signed in
 * and shows each womp's logo from that womp; and the sign-out form, which goes on to
 * the sign-in service at `issuer`.
 */
export function pageCsp(issuer: string | undefined): string {
  const formTargets = issuer === undefined ? [] : [new URL(issuer).origin];
  return [
    ...BASE,
    ['form-action', "'self'", ...formTargets].join(' '),
    "script-src 'self'",
    "connect-src 'self'",
    "img-src 'self' https:",
  ].join('; ');
}

export function setPageHeaders(c: Context, csp: string): void {
  c.header('Content-Security-Policy', csp);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'private, no-cache');
}
