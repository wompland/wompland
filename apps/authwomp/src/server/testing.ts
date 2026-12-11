import { createHash } from 'node:crypto';
import type { Hono } from 'hono';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import { hashToken } from '../core/ids.ts';
import { createApp } from './app.ts';
import { SigningKey } from './keys.ts';
import { SESSION_COOKIE } from './session.ts';
import { Store } from './store.ts';

export const ISSUER = 'https://auth.example';

/** A clock that only moves when a test moves it. */
export class TestClock {
  ms = Date.parse('2026-01-01T00:00:00Z');
  readonly now = (): number => this.ms;

  advance(ms: number): void {
    this.ms += ms;
  }
}

export interface TestApp {
  app: Hono;
  store: Store;
  clock: TestClock;
  signingKey: SigningKey;
}

export async function createTestApp(): Promise<TestApp> {
  const clock = new TestClock();
  const store = new Store(':memory:', clock.now);
  const signingKey = await SigningKey.loadOrCreate(store);
  const app = createApp({ issuer: ISSUER, store, signingKey, now: clock.now });
  return { app, store, clock, signingKey };
}

export interface SignedIn {
  user: User;
  /** The Cookie header that carries the session. */
  cookie: string;
}

/** Creates a user with a session, as if they had just signed in. */
export function signIn(t: TestApp, user: { name?: string; isAdmin?: boolean } = {}): SignedIn {
  const created = t.store.createUser({ name: user.name ?? 'Ada', isAdmin: user.isAdmin ?? false });
  return { user: created, cookie: `${SESSION_COOKIE}=${t.store.createSession(created.id)}` };
}

export const CLIENT_SECRET = 'client-secret';
export const REDIRECT_URI = 'https://app.example/callback';

export function registerClient(t: TestApp, kind: 'confidential' | 'public'): Client {
  return t.store.createClient({
    name: 'App',
    redirectUris: [REDIRECT_URI],
    secretHash: kind === 'confidential' ? hashToken(CLIENT_SECRET) : null,
    createdBy: t.store.createUser({ name: 'Admin', isAdmin: true }).id,
  });
}

export const PKCE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
export const PKCE_CHALLENGE = createHash('sha256').update(PKCE_VERIFIER).digest('base64url');

/** Headers for a form post from AuthWomp's own pages, which the CSRF check accepts. */
export function formHeaders(cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    origin: ISSUER,
  };
  if (cookie !== undefined) headers['cookie'] = cookie;
  return headers;
}
