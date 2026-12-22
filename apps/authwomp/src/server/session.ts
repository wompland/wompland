import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { User } from '../core/account.ts';
import type { UserId } from '../core/ids.ts';
import { AccountBlockedError } from './errors.ts';
import type { Store } from './store/store.ts';
import { SESSION_LIFETIME_MS } from './store/sessions.ts';

export const SESSION_COOKIE = 'authwomp_session';

export interface CurrentSession {
  user: User;
  /** Seconds since the epoch. */
  authTime: number;
}

/** The browser session for AuthWomp itself: a random id in a cookie, its hash in the store. */
export class Sessions {
  readonly #store: Store;
  readonly #secure: boolean;

  /** `secure` marks the cookie Secure, which a browser needs HTTPS to send. */
  constructor(store: Store, secure: boolean) {
    this.#store = store;
    this.#secure = secure;
  }

  /** The signed-in person, if any. A blocked account is never signed in. */
  current(c: Context): CurrentSession | undefined {
    const id = getCookie(c, SESSION_COOKIE);
    const session = id === undefined ? undefined : this.#store.sessions.find(id);
    if (session === undefined) return undefined;
    const user = this.#store.accounts.get(session.userId);
    if (user.blockedAt !== undefined) return undefined;
    return { user, authTime: session.authTime };
  }

  /** Signs the browser in as `userId`, replacing any session it had. A blocked account gets no session. */
  start(c: Context, userId: UserId): void {
    if (this.#store.accounts.get(userId).blockedAt !== undefined) throw new AccountBlockedError();
    this.end(c);
    setCookie(c, SESSION_COOKIE, this.#store.sessions.create(userId), {
      httpOnly: true,
      sameSite: 'Lax',
      secure: this.#secure,
      path: '/',
      maxAge: SESSION_LIFETIME_MS / 1000,
    });
  }

  /** Signs the browser out here, and out of every app the person opened with this session. */
  end(c: Context): void {
    const id = getCookie(c, SESSION_COOKIE);
    if (id === undefined) return;
    const session = this.#store.sessions.find(id);
    if (session !== undefined) this.#store.grants.revokeSignIn(session);
    this.#store.sessions.delete(id);
    deleteCookie(c, SESSION_COOKIE, { path: '/', secure: this.#secure });
  }
}
