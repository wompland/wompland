import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { CookieOptions } from 'hono/utils/cookie';

/** How long the browser has to come back from the provider, and then to load the page. */
const ATTEMPT_SECONDS = 60;
/**
 * How often the provider may leave the browser without an answer before the womp shows the page
 * anyway. People click twice or stop a page, so one time says nothing about the provider.
 */
const MAX_UNANSWERED = 3;
const UNTIL_SIGN_IN = 'until-sign-in';

/**
 * Decides when a page load may ask the provider who is signed in, so that a browser never goes
 * round for ever. The answer "nobody" counts for one page load, because the person may sign in at
 * the provider right after it. A cookie says what this browser did last: how many attempts got no
 * answer, or which attempt got one.
 */
export class SilentAttempts {
  readonly #cookie: string;
  readonly #cookieOptions: CookieOptions;
  readonly #seconds: () => number;
  /**
   * When each answer that no page load used yet expires, by attempt. Kept here, because a cookie
   * cannot be taken back with a 304.
   */
  readonly #unusedAnswers = new Map<string, number>();
  /** The page loads that used an answer. One can ask several times, as it passes several routes. */
  readonly #answered = new WeakSet<Request>();

  constructor(cookie: string, cookieOptions: CookieOptions, seconds: () => number) {
    this.#cookie = cookie;
    this.#cookieOptions = cookieOptions;
    this.#seconds = seconds;
  }

  /** Uses up the answer that the browser came back with, if any. */
  begin(c: Context): 'ask' | 'show page' {
    const last = getCookie(c, this.#cookie) ?? '';
    if (last === UNTIL_SIGN_IN || this.#hasAnswer(c, last)) return 'show page';
    const unanswered = /^\d$/.test(last) ? Number(last) : 0;
    if (unanswered >= MAX_UNANSWERED) return 'show page';
    this.#remember(c, String(unanswered + 1), ATTEMPT_SECONDS);
    return 'ask';
  }

  /** The provider answered that nobody is signed in. `attempt` is a name that is used only once. */
  foundNobody(c: Context, attempt: string): void {
    const now = this.#seconds();
    for (const [old, expiresAt] of this.#unusedAnswers) {
      if (expiresAt <= now) this.#unusedAnswers.delete(old);
    }
    this.#unusedAnswers.set(attempt, now + ATTEMPT_SECONDS);
    this.#remember(c, attempt, ATTEMPT_SECONDS);
  }

  /** Until the person signs in again, or closes the browser. */
  stop(c: Context): void {
    this.#remember(c, UNTIL_SIGN_IN);
  }

  signedIn(c: Context): void {
    deleteCookie(c, this.#cookie, this.#cookieOptions);
  }

  #hasAnswer(c: Context, attempt: string): boolean {
    if (this.#unusedAnswers.delete(attempt)) this.#answered.add(c.req.raw);
    return this.#answered.has(c.req.raw);
  }

  #remember(c: Context, value: string, maxAge?: number): void {
    setCookie(c, this.#cookie, value, {
      ...this.#cookieOptions,
      ...(maxAge === undefined ? {} : { maxAge }),
    });
  }
}
