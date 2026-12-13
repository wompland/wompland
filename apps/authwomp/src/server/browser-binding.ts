import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { hashToken, randomToken } from '../core/ids.ts';
import { TICKET_LIFETIME_MS } from './store/tickets.ts';

/** The sign-ins whose ticket is tied to the browser that asked for it. */
export type BoundSignIn = 'oauth' | 'email';

const COOKIE: Record<BoundSignIn, string> = { oauth: 'authwomp_oauth', email: 'authwomp_email' };
const PATH = '/login';

/**
 * Ties a sign-in ticket to the browser that started it: a random value in a
 * cookie, its hash in the ticket. Without it, someone could start a sign-in
 * as themselves and get another browser to finish it, which would sign that
 * browser in to their account (login CSRF).
 */
export class BrowserBinding {
  readonly #secure: boolean;

  /** `secure` marks the cookie Secure, which a browser needs HTTPS to send. */
  constructor(issuer: string) {
    this.#secure = issuer.startsWith('https:');
  }

  /**
   * Sets the binding cookie and returns the hash to keep in the ticket. A
   * browser that already holds one keeps its value, so sign-ins started in
   * two tabs both finish.
   */
  bind(c: Context, kind: BoundSignIn): string {
    const value = getCookie(c, COOKIE[kind]) ?? randomToken();
    setCookie(c, COOKIE[kind], value, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: this.#secure,
      path: PATH,
      maxAge: TICKET_LIFETIME_MS[kind] / 1000,
    });
    return hashToken(value);
  }

  /** Whether this browser holds the binding whose hash is `hash`. */
  holds(c: Context, kind: BoundSignIn, hash: string): boolean {
    const value = getCookie(c, COOKIE[kind]);
    return value !== undefined && hashToken(value) === hash;
  }

  release(c: Context, kind: BoundSignIn): void {
    if (getCookie(c, COOKIE[kind]) === undefined) return;
    deleteCookie(c, COOKIE[kind], { path: PATH, secure: this.#secure });
  }
}
