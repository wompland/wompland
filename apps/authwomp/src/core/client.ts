import { timingSafeEqual } from 'node:crypto';
import { OAuthError } from './errors.ts';
import type { ClientId, UserId } from './ids.ts';
import { hashToken } from './ids.ts';

export interface Client {
  id: ClientId;
  name: string;
  /** Exact match, no wildcards. */
  redirectUris: string[];
  /** null for a public client, which authenticates with PKCE alone. */
  secretHash: string | null;
  createdBy: UserId;
  createdAt: string;
}

export class InvalidRedirectUriError extends Error {}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isRegisteredRedirect(client: Client, redirectUri: string): boolean {
  return client.redirectUris.includes(redirectUri);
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
  if (uris.length === 0) throw new InvalidRedirectUriError('Add at least one redirect URI.');
  for (const uri of uris) assertRedirectUri(uri);
  return [...new Set(uris)];
}

function assertRedirectUri(uri: string): void {
  if (!URL.canParse(uri)) throw new InvalidRedirectUriError(`${uri} is not an absolute URL.`);
  const url = new URL(uri);
  if (url.hash !== '' || uri.includes('#')) {
    throw new InvalidRedirectUriError(`${uri} has a fragment, which redirect URIs may not have.`);
  }
  const isLoopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !isLoopback) {
    throw new InvalidRedirectUriError(`${uri} must use https, or http on localhost.`);
  }
}

/**
 * Checks the secret a client presented at the token endpoint. A confidential
 * client must present its secret; a public client must present none.
 */
export function authenticateClient(client: Client, secret: string | undefined): void {
  if (client.secretHash === null) {
    if (secret !== undefined) throw new OAuthError('invalid_client', 'This client has no secret.');
    return;
  }
  if (secret === undefined || !hashesMatch(hashToken(secret), client.secretHash)) {
    throw new OAuthError('invalid_client', 'Client authentication failed.');
  }
}

function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
