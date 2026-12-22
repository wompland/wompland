import type { AppScope, PersonScope, WompScope } from '@wompland/domain';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import type { Declaration } from './declaration.ts';
import type { Provider } from './provider.ts';

/** How long before a token expires a new one is fetched, so that none expires on its way. */
const EXPIRY_MARGIN_SECONDS = 30;

/** What lets a womp act for a person at other womps: the refresh token of a sign-in or a connection. */
export interface Grant {
  refreshToken: string;
}

/** A body is sent again when the token has to be replaced, so it is a string and not a stream. */
export interface WompRequest extends Omit<RequestInit, 'body' | 'redirect'> {
  body?: string;
}

/** Sends a request to a path at another womp, with a token for it. Any answer but a 401 comes back as it is. */
export type FetchWithToken = (path: string, request?: WompRequest) => Promise<Response>;

/** Which token a request needs. */
export interface TokenRequest {
  /** The origin of the womp that will receive the token. */
  destination: string;
  scope: WompScope;
  /** Whom it acts for. Undefined when the womp acts as itself. */
  grant: Grant | undefined;
}

interface KnownToken {
  token: string;
  staleAt: number;
}

/** Tokens for other womps, kept in memory until shortly before they expire. */
export class DestinationTokens {
  readonly #provider: Provider;
  readonly #seconds: () => number;
  readonly #known = new Map<string, KnownToken>();
  readonly #asking = new Map<string, Promise<string>>();

  constructor(provider: Provider, seconds: () => number) {
    this.#provider = provider;
    this.#seconds = seconds;
  }

  /** Calls that arrive together share one request to the provider. */
  get(request: TokenRequest): Promise<string> {
    const key = keyOf(request);
    const known = this.#known.get(key);
    if (known !== undefined && known.staleAt > this.#seconds()) return Promise.resolve(known.token);
    let asking = this.#asking.get(key);
    if (asking === undefined) {
      asking = this.#ask(key, request).finally(() => this.#asking.delete(key));
      this.#asking.set(key, asking);
    }
    return asking;
  }

  /** Forgets a token that was refused, unless a newer one has taken its place. */
  drop(request: TokenRequest, refused: string): void {
    const key = keyOf(request);
    if (this.#known.get(key)?.token === refused) this.#known.delete(key);
  }

  async #ask(key: string, request: TokenRequest): Promise<string> {
    const askedAt = this.#seconds();
    const { token, lifetimeSeconds } = await this.#provider.destinationToken(request);
    requireTokenFor(request.destination, token);
    this.#forgetStale();
    this.#known.set(key, { token, staleAt: askedAt + lifetimeSeconds - EXPIRY_MARGIN_SECONDS });
    return token;
  }

  #forgetStale(): void {
    const now = this.#seconds();
    for (const [key, { staleAt }] of this.#known) {
      if (staleAt <= now) this.#known.delete(key);
    }
  }
}

/** What a womp needs to call another one. */
export interface Calling {
  declaration: Declaration;
  tokens: DestinationTokens;
  fetch: typeof fetch;
}

/**
 * Another womp, at an address from this womp's own settings. Never make one
 * for an address that a person or a feed supplied: it is sent tokens.
 */
export class Destination {
  readonly #origin: string;
  readonly #declaration: Declaration;
  readonly #tokens: DestinationTokens;
  readonly #fetch: typeof fetch;

  constructor(address: string, calling: Calling) {
    const url = new URL(address);
    if (url.pathname !== '/') throw new Error(`A womp's address has no path, but got ${address}`);
    this.#origin = url.origin;
    this.#declaration = calling.declaration;
    this.#tokens = calling.tokens;
    this.#fetch = calling.fetch;
  }

  /** Calls for the person who gave this womp `grant`, with a scope from the `wompScopes` option. */
  forPerson(grant: Grant, scope: PersonScope): FetchWithToken {
    this.#declaration.requirePersonScope(scope);
    return this.#fetchWith({ destination: this.#origin, scope, grant });
  }

  /** Calls as this womp itself, with a scope from the `appScopes` option. */
  asApp(scope: AppScope): FetchWithToken {
    this.#declaration.requireAppScope(scope);
    return this.#fetchWith({ destination: this.#origin, scope, grant: undefined });
  }

  #fetchWith(needed: TokenRequest): FetchWithToken {
    return async (path, request = {}) => {
      const url = this.#urlOf(path);
      const token = await this.#tokenFor(needed, request.signal);
      const response = await this.#send(url, request, token);
      if (response.status !== 401) return response;
      await response.body?.cancel();
      this.#tokens.drop(needed, token);
      return this.#send(url, request, await this.#tokenFor(needed, request.signal));
    };
  }

  async #tokenFor(needed: TokenRequest, signal: WompRequest['signal']): Promise<string> {
    if (!signal) return this.#tokens.get(needed);
    signal.throwIfAborted();
    return unlessAborted(this.#tokens.get(needed), signal);
  }

  #urlOf(path: string): string {
    const url = URL.parse(path, this.#origin);
    if (!path.startsWith('/') || url?.origin !== this.#origin) {
      throw new Error(`Not a path at ${this.#origin}: ${path}`);
    }
    return url.href;
  }

  /** Never follows a redirect, because it could lead the token to another origin. */
  #send(url: string, request: WompRequest, token: string): Promise<Response> {
    const headers = new Headers(request.headers);
    headers.set('authorization', `Bearer ${token}`);
    return this.#fetch(url, { ...request, headers, redirect: 'error' });
  }
}

function keyOf({ destination, scope, grant }: TokenRequest): string {
  return JSON.stringify([destination, scope, grant?.refreshToken]);
}

/**
 * Refuses a token that is not for the womp about to receive it. A provider that
 * does not know destinations ignores the one asked for, and answers with a
 * token of another kind.
 */
function requireTokenFor(destination: string, token: string): void {
  if (!isTokenFor(destination, token)) {
    throw new Error(`The provider gave a token that is not for ${destination}`);
  }
}

function isTokenFor(destination: string, token: string): boolean {
  try {
    return decodeProtectedHeader(token).typ === 'at+jwt' && decodeJwt(token).aud === destination;
  } catch {
    return false;
  }
}

/** Stops waiting when `signal` aborts. The work goes on, because other calls may share it. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason as Error);
    signal.addEventListener('abort', abort);
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
