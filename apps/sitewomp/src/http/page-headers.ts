import type { Context } from 'hono';

const BASE = [
  "default-src 'none'",
  "manifest-src 'self'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "require-trusted-types-for 'script'",
];
const NO_TRUSTED_TYPES = "trusted-types 'none'";

/** The homepage runs no scripts and has no form. */
export const HOMEPAGE_CSP = [
  ...BASE,
  "style-src 'self'",
  NO_TRUSTED_TYPES,
  "form-action 'none'",
  "img-src 'self'",
].join('; ');

/**
 * What the other pages need: the app menu's script, which asks who is signed in and shows
 * each womp's logo from that womp; and the sign-out form, which goes on to AuthWomp at `issuer`.
 *
 * `nonce` is for a page with the editor. CodeMirror makes a style sheet of its own, and ProseMirror reads
 * what a person pastes in a document that runs nothing.
 */
export function pageCsp(issuer: string, nonce?: string): string {
  return [
    ...BASE,
    ...(nonce === undefined
      ? ["style-src 'self'", NO_TRUSTED_TYPES]
      : [`style-src 'self' 'nonce-${nonce}'`, 'trusted-types ProseMirrorClipboard']),
    `form-action 'self' ${new URL(issuer).origin}`,
    "script-src 'self'",
    "connect-src 'self'",
    "img-src 'self' https: blob:",
  ].join('; ');
}

export function setPageHeaders(c: Context, csp: string): void {
  c.header('Content-Security-Policy', csp);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', 'private, no-cache');
}
