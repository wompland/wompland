import { log } from '@wompland/telemetry';
import { decodeJwt } from 'jose';
import type { Provider, VerifiedTokens } from './provider.ts';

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

/** A sign-in, as the session cookie holds it, or with the tokens from a later check. */
export interface Session {
  /** Names the person, and is the hint the provider wants at sign-out. Verified when we got it. */
  idToken: string;
  accessToken: string;
  /** Without one the provider cannot be asked again, so the session is short. */
  refreshToken?: string;
  /** When the provider last said the person may use the womp, in seconds since the epoch. */
  checkedAt: number;
  /** When the session ends however often it is rechecked. */
  expiresAt: number;
}

interface Check {
  /** Undefined once the provider has said no, which is final for this sign-in. */
  session: Session | undefined;
  retryAt: number;
  expiresAt: number;
}

/**
 * Rechecks sessions with the provider and remembers the answers in memory.
 * The answers never go in the cookie: a response that arrives late would
 * otherwise put back a session the person has since signed out of. After a
 * restart, the next request of each session asks again.
 */
export class Rechecker {
  readonly #provider: Provider;
  readonly #seconds: () => number;
  /** Keyed by the ID token in the cookie, which is unique to each sign-in. */
  readonly #checks = new Map<string, Check>();
  readonly #asking = new Map<string, Promise<void>>();

  constructor(provider: Provider, seconds: () => number) {
    this.#provider = provider;
    this.#seconds = seconds;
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
    this.#forgetExpired();
    if (answer === 'none') {
      this.#checks.set(key, { session, retryAt: this.#seconds() + RETRY_SECONDS, expiresAt });
    } else {
      this.#checks.set(key, { session: answer, retryAt: 0, expiresAt });
    }
  }

  async #answer(session: Session): Promise<Session | undefined | 'none'> {
    if (session.refreshToken === undefined) return undefined;
    let tokens: VerifiedTokens | undefined;
    try {
      tokens = await this.#provider.refresh(session.refreshToken);
    } catch (error) {
      log.error('Could not recheck a sign-in with the provider', error);
      return 'none';
    }
    if (tokens === undefined || tokens.claims.sub !== decodeJwt(session.idToken).sub) {
      return undefined;
    }
    return sessionFrom(
      { refreshToken: session.refreshToken, ...tokens },
      this.#seconds(),
      session.expiresAt,
    );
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

export function sessionFrom(
  tokens: Omit<VerifiedTokens, 'claims'>,
  checkedAt: number,
  expiresAt: number,
): Session {
  const { idToken, accessToken, refreshToken } = tokens;
  const session: Session = { idToken, accessToken, checkedAt, expiresAt };
  if (refreshToken !== undefined) session.refreshToken = refreshToken;
  return session;
}
