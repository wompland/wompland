import type { Context } from 'hono';

/** A Content Security Policy: each directive, and the sources it allows. */
export type Csp = Readonly<Record<string, string>>;

const BASE: Csp = {
  'default-src': "'none'",
  'manifest-src': "'self'",
  'style-src': "'self'",
  'font-src': "'self'",
  'frame-ancestors': "'none'",
  'base-uri': "'none'",
};

/** The homepage runs no scripts and has no form. */
export const HOMEPAGE_CSP: Csp = { ...BASE, 'form-action': "'none'", 'img-src': "'self'" };

/**
 * What the other pages need: their scripts; the app menu, which asks who is signed in
 * and shows each womp's logo from that womp; and the sign-out form, which goes on to
 * the sign-in service at `issuer`. A page that needs more replaces a directive.
 */
export function pageCsp(issuer: string | undefined): Csp {
  return {
    ...BASE,
    'form-action': issuer === undefined ? "'self'" : `'self' ${new URL(issuer).origin}`,
    'script-src': "'self'",
    'connect-src': "'self'",
    'img-src': "'self' https:",
  };
}

/** For a womp whose scripts write no markup: the browser refuses any that does. */
export const NO_SCRIPTED_MARKUP: Csp = {
  'require-trusted-types-for': "'script'",
  'trusted-types': "'none'",
};

/** The headers of every page. A womp that needs another value sets it after this. */
export function setPageHeaders(c: Context, csp: Csp): void {
  c.header('Content-Security-Policy', headerValue(csp));
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'private, no-cache');
}

function headerValue(csp: Csp): string {
  return Object.entries(csp)
    .map(([directive, sources]) => `${directive} ${sources}`)
    .join('; ');
}
