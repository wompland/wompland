import { log } from '@wompland/telemetry';
import { decodeJwt } from 'jose';
import type { Provider, RefreshedTokens } from './provider.ts';
import type { SessionFile } from './session-file.ts';
import type { Session } from './session.ts';

/**
 * How long an answer of the provider counts. Long enough for the requests of one page, and so
 * short that someone who signs out at AuthWomp finds themselves signed out here too.
 */
const RECHECK_SECONDS = 5;
/** How long a session lasts when the provider gave nothing to ask it again with. */
const UNCHECKABLE_LIMIT_SECONDS = 15 * 60;
/** How long after the last check a session lasts while the provider cannot be reached. */
const UNCHECKED_LIMIT_SECONDS = 60 * 60;
/** How long to wait before asking a provider that gave no answer again. */
const RETRY_SECONDS = 60;

interface Check {
  /** Undefined once the provider has said no or the person signed out, which is final for this sign-in. */
  session: Session | undefined;
  retryAt: number;
  expiresAt: number;
}

/**
 * Rechecks sessions with the provider and remembers the answers in memory.
 * The answers never go in the cookie: a response that arrives late would
 * otherwise put back a session the person has since signed out of. After a
 * restart, the next request of each session asks again. When the provider replaces
 * refresh tokens, the newest are kept in a file for that.
 */
export class Rechecker {
  readonly #provider: Provider;
  readonly #seconds: () => number;
  /** Keyed by the ID token in the cookie, which is unique to each sign-in. */
  readonly #checks = new Map<string, Check>();
  readonly #asking = new Map<string, Promise<void>>();
  readonly #file: SessionFile | undefined;
  /** Whether the refresh tokens in the cookies are not the ones to ask with after a restart. */
  #replacesTokens: boolean;

  constructor(provider: Provider, seconds: () => number, file?: SessionFile) {
    this.#provider = provider;
    this.#seconds = seconds;
    this.#file = file;
    for (const [key, session] of file?.read() ?? []) {
      this.#checks.set(key, { session, retryAt: 0, expiresAt: session.expiresAt });
    }
    this.#replacesTokens = this.#checks.size > 0;
  }

  /** The session with its newest tokens, or undefined when the person may no longer use the womp. */
  async current(stored: Session): Promise<Session | undefined> {
    const known = this.#checks.get(stored.idToken);
    const session = known === undefined ? stored : known.session;
    if (session === undefined || this.#uncheckedFor(session) < trustedFor(session)) return session;
    if (known === undefined || this.#seconds() >= known.retryAt) {
      await this.#askOnce(stored.idToken, session);
    }
    const latest = this.#checks.get(stored.idToken)?.session;
    if (latest === undefined || this.#uncheckedFor(latest) >= UNCHECKED_LIMIT_SECONDS) {
      return undefined;
    }
    return latest;
  }

  /** Ends a session whose person signs out, also for an answer that is still on its way. */
  end({ idToken, expiresAt }: Session): void {
    this.#checks.set(idToken, { session: undefined, retryAt: 0, expiresAt });
    this.#keep();
  }

  #uncheckedFor(session: Session): number {
    return this.#seconds() - session.checkedAt;
  }

  /** Requests that arrive together share one question. */
  async #askOnce(key: string, session: Session): Promise<void> {
    let asking = this.#asking.get(key);
    if (asking === undefined) {
      asking = this.#ask(key, session).finally(() => this.#asking.delete(key));
      this.#asking.set(key, asking);
    }
    await asking;
  }

  async #ask(key: string, session: Session): Promise<void> {
    const { expiresAt } = session;
    const answer = await this.#answer(session);
    if (this.#hasEnded(key)) return;
    this.#forgetExpired();
    if (answer === 'none') {
      this.#checks.set(key, { session, retryAt: this.#seconds() + RETRY_SECONDS, expiresAt });
    } else {
      this.#checks.set(key, { session: answer, retryAt: 0, expiresAt });
      if (answer !== undefined && answer.refreshToken !== session.refreshToken) {
        this.#replacesTokens = true;
      }
      this.#keep();
    }
  }

  #hasEnded(key: string): boolean {
    const known = this.#checks.get(key);
    return known !== undefined && known.session === undefined;
  }

  /** Does nothing with a provider such as AuthWomp, whose refresh tokens stay the same. */
  #keep(): void {
    if (!this.#replacesTokens) return;
    const sessions = [...this.#checks].flatMap(([key, { session }]) =>
      session === undefined ? [] : [[key, session] as const],
    );
    this.#file?.write(new Map(sessions));
  }

  async #answer(session: Session): Promise<Session | undefined | 'none'> {
    if (session.refreshToken === undefined) return undefined;
    let tokens: RefreshedTokens | undefined;
    try {
      tokens = await this.#provider.refresh(session.refreshToken);
    } catch (error) {
      log.error('Could not recheck a sign-in with the provider', error);
      return 'none';
    }
    if (tokens === undefined) return undefined;
    const next: Session = { ...session, ...tokens, checkedAt: this.#seconds() };
    // Without a new ID token the session goes on for the person who signed in, and nobody else.
    return decodeJwt(next.idToken).sub === decodeJwt(session.idToken).sub ? next : undefined;
  }

  #forgetExpired(): void {
    const now = this.#seconds();
    for (const [key, check] of this.#checks) {
      if (check.expiresAt <= now) this.#checks.delete(key);
    }
  }
}

function trustedFor({ refreshToken }: Session): number {
  return refreshToken === undefined ? UNCHECKABLE_LIMIT_SECONDS : RECHECK_SECONDS;
}
