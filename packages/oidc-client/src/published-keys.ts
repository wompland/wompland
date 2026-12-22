import { log } from '@wompland/telemetry';
import type { JSONWebKeySet, JWTVerifyGetKey } from 'jose';
import { createLocalJWKSet, errors } from 'jose';

/** How old the keys may be before they are fetched again. */
const FRESH_SECONDS = 10 * 60;
/** How long the keys go on working while the provider cannot be reached. */
const USABLE_SECONDS = 60 * 60;
/** How long to wait between fetches, so that bad tokens cannot make a womp flood the provider. */
const RETRY_SECONDS = 30;

/** The womp cannot check any token, because it has not reached the provider for too long. */
export class KeysUnavailableError extends Error {
  constructor() {
    super('The provider’s keys are not available');
    this.name = 'KeysUnavailableError';
  }
}

interface FetchedKeys {
  kids: Set<string | undefined>;
  find: JWTVerifyGetKey;
  fetchedAt: number;
}

/**
 * The provider's signing keys, kept in memory. `createRemoteJWKSet` of jose
 * refuses every token while a fetch of keys it considers old fails. This goes
 * on with the keys it has, so that a short outage of the provider stops nothing.
 */
export class PublishedKeys {
  readonly #fetchKeys: () => Promise<JSONWebKeySet>;
  readonly #seconds: () => number;
  #keys: FetchedKeys | undefined;
  #triedAt = -Infinity;
  #fetching: Promise<void> | undefined;

  constructor(fetchKeys: () => Promise<JSONWebKeySet>, seconds: () => number) {
    this.#fetchKeys = fetchKeys;
    this.#seconds = seconds;
  }

  /** The key a token names. Pass it to `jwtVerify`. */
  readonly find: JWTVerifyGetKey = async (header, token) => {
    if (this.#shouldFetch(header.kid)) await this.#fetchOnce();
    const keys = this.#usableKeys();
    if (keys === undefined) throw new KeysUnavailableError();
    // `find` would take the only key there is for a token that names none.
    if (!keys.kids.has(header.kid)) throw new errors.JWKSNoMatchingKey();
    return keys.find(header, token);
  };

  #shouldFetch(kid: string | undefined): boolean {
    const keys = this.#usableKeys();
    const isFresh = keys !== undefined && this.#since(keys.fetchedAt) < FRESH_SECONDS;
    if (isFresh && keys.kids.has(kid)) return false;
    return this.#fetching !== undefined || this.#since(this.#triedAt) >= RETRY_SECONDS;
  }

  #usableKeys(): FetchedKeys | undefined {
    const keys = this.#keys;
    return keys !== undefined && this.#since(keys.fetchedAt) < USABLE_SECONDS ? keys : undefined;
  }

  /** Tokens that arrive together share one fetch. */
  #fetchOnce(): Promise<void> {
    this.#fetching ??= this.#fetch().finally(() => (this.#fetching = undefined));
    return this.#fetching;
  }

  async #fetch(): Promise<void> {
    this.#triedAt = this.#seconds();
    try {
      const jwks = await this.#fetchKeys();
      this.#keys = {
        kids: new Set(jwks.keys.map(({ kid }) => kid)),
        find: createLocalJWKSet(jwks),
        fetchedAt: this.#seconds(),
      };
    } catch (error) {
      log.error('Could not fetch the provider’s keys', error);
    }
  }

  #since(seconds: number): number {
    return this.#seconds() - seconds;
  }
}
