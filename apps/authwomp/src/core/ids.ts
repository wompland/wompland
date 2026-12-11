import { createHash, randomBytes, randomUUID } from 'node:crypto';

export type UserId = string & { readonly __brand: 'UserId' };
export type ClientId = string & { readonly __brand: 'ClientId' };

export function newUserId(): UserId {
  return randomUUID() as UserId;
}

export function newClientId(): ClientId {
  return randomToken(16) as ClientId;
}

/** A random, URL-safe secret: session ids, codes, access tokens, tickets and client secrets. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** How a secret token is stored: only its SHA-256, so a leaked database holds no usable token. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}
