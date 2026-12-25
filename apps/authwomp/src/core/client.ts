import type { DestinationName, WompScope } from '@wompland/domain';
import type { AppAccess } from './access.ts';
import type { Authentication, Proof } from './client-authentication.ts';
import { isSecret, isSignedWith } from './client-authentication.ts';
import { OAuthError } from './errors.ts';
import type { ClientId, UserId } from './ids.ts';

/** What an app offers other womps, at the address their tokens name. */
export interface ClientApi {
  destination: DestinationName;
  /** An origin with no trailing slash, the same as the womp's own `APP_URL`. */
  address: string;
}

export interface Client {
  id: ClientId;
  name: string;
  /** Exact match, no wildcards. */
  redirectUris: string[];
  authentication: Authentication;
  access: AppAccess;
  /** Where the app menu sends people. The menu leaves the app out when this is unset. */
  homeUrl?: string;
  /** A square image for the app menu. */
  logoUrl?: string;
  /** Set when other womps may call this one with a token. */
  api?: ClientApi;
  /** What it may ask womps for. Unused for an agent, which gets what each person agrees to. */
  mayAskFor: WompScope[];
  /** Whether people can connect it, so that it can act for them while they are away. */
  mayConnect: boolean;
  /**
   * Whether it is one of WompLand's own womps. To people WompLand is one app, so such a womp
   * connects without asking them, and is not listed as an app that they connected. Only an admin
   * says so: an app cannot ask for it.
   */
  isPartOfWompLand: boolean;
  createdBy: UserId;
  createdAt: string;
}

/** What an admin typed about an app cannot be used. The message says why. */
export class InvalidClientError extends Error {}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isRegisteredRedirect(client: Client, redirectUri: string): boolean {
  return client.redirectUris.includes(redirectUri);
}

/** Those of `scopes` that the app may have now. */
export function allowedScopes(client: Client, scopes: WompScope[]): WompScope[] {
  return scopes.filter((scope) => client.mayAskFor.includes(scope));
}

/**
 * Where a client may send a person back to after they sign out: anywhere on
 * the origin of one of its redirect URIs. Clients are first-party and
 * registered by admins, so the origin already says what belongs to the app,
 * and no second list of URIs needs registering.
 */
export function isPostLogoutRedirect(client: Client, uri: string): boolean {
  if (!URL.canParse(uri) || uri.includes('#')) return false;
  const origin = new URL(uri).origin;
  return client.redirectUris.some((redirectUri) => new URL(redirectUri).origin === origin);
}

/**
 * Parses the redirect URIs an admin typed, one per line. Each must be an
 * absolute https URL without a fragment, or http on a loopback host for local
 * development.
 */
export function parseRedirectUris(text: string): string[] {
  const uris = text
    .split(/\s+/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (uris.length === 0) throw new InvalidClientError('Add at least one redirect URI.');
  for (const uri of uris) assertRedirectUri(uri);
  return [...new Set(uris)];
}

/** Parses an optional URL an admin typed for the app menu: https, or http on localhost. */
export function parseAppUrl(label: string, text: string): string | undefined {
  const value = text.trim();
  if (value === '') return undefined;
  if (!URL.canParse(value)) throw new InvalidClientError(`${label} is not an absolute URL.`);
  const url = new URL(value);
  if (url.protocol !== 'https:' && !isLoopbackHttp(url)) {
    throw new InvalidClientError(`${label} must use https, or http on localhost.`);
  }
  return url.href;
}

/**
 * Parses an address an admin typed that has to be only an origin, such as an app's own or its
 * API's. Tokens name an API by it exactly.
 */
export function parseOrigin(label: string, text: string): string {
  const href = parseAppUrl(label, text);
  if (href === undefined) throw new InvalidClientError(`${label} is missing.`);
  const { origin } = new URL(href);
  if (href !== `${origin}/`) {
    throw new InvalidClientError(`${label} must have nothing after the host name.`);
  }
  return origin;
}

export function isLoopbackHttp(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

export function assertRedirectUri(uri: string): void {
  if (!URL.canParse(uri)) throw new InvalidClientError(`${uri} is not an absolute URL.`);
  const url = new URL(uri);
  if (url.hash !== '' || uri.includes('#')) {
    throw new InvalidClientError(`${uri} has a fragment, which redirect URIs may not have.`);
  }
  if (url.protocol !== 'https:' && !isLoopbackHttp(url)) {
    throw new InvalidClientError(`${uri} must use https, or http on localhost.`);
  }
}

/** Throws an OAuthError unless `proof` is the kind that the app is registered with, and right. */
export async function authenticateClient(
  { id, authentication }: Pick<Client, 'id' | 'authentication'>,
  proof: Proof,
  server: { issuer: string; now: number },
): Promise<void> {
  switch (authentication.kind) {
    case 'public':
      if (proof.kind === 'none') return;
      break;
    case 'secret':
      if (proof.kind === 'secret' && isSecret(proof.secret, authentication.hash)) return;
      break;
    case 'keys':
      if (proof.kind !== 'assertion') break;
      for (const key of authentication.keys) {
        if (await isSignedWith(key, proof.assertion, { ...server, clientId: id })) return;
      }
      break;
  }
  throw new OAuthError('invalid_client', 'Client authentication failed.');
}
