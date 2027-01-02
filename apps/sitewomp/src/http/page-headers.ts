import * as pages from '@wompland/pages';
import type { Csp } from '@wompland/pages';
import type { Context } from 'hono';

export const HOMEPAGE_CSP: Csp = { ...pages.HOMEPAGE_CSP, ...pages.NO_SCRIPTED_MARKUP };

/**
 * `nonce` is for a page with the editor. CodeMirror makes a style sheet of its own, and ProseMirror reads
 * what a person pastes in a document that runs nothing.
 */
export function pageCsp(issuer: string, nonce?: string): Csp {
  return {
    ...pages.pageCsp(issuer),
    ...pages.NO_SCRIPTED_MARKUP,
    'img-src': "'self' https: blob:",
    ...(nonce === undefined ? {} : editorSources(nonce)),
  };
}

const editorSources = (nonce: string): Csp => ({
  'style-src': `'self' 'nonce-${nonce}'`,
  'trusted-types': 'ProseMirrorClipboard',
});

export function setPageHeaders(c: Context, csp: Csp): void {
  pages.setPageHeaders(c, csp);
  c.header('Referrer-Policy', 'same-origin');
}
