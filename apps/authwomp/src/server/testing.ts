import type { Hono } from 'hono';
import { createApp } from './app.ts';
import { SigningKey } from './keys.ts';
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
  const app = createApp({ issuer: ISSUER, store, signingKey });
  return { app, store, clock, signingKey };
}
