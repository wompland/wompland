import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import { rotateYearly } from './key-rotation.ts';

const DAY = 24 * 60 * 60_000;
let checks: number;

beforeEach(() => {
  checks = 0;
});

it('checks the key at start, and then once a day', (test) => {
  test.mock.timers.enable({ apis: ['setInterval'] });
  rotateYearly({ rotateWhenDue: () => Promise.resolve(void checks++) });
  assert.equal(checks, 1);
  test.mock.timers.tick(DAY - 1);
  assert.equal(checks, 1);
  test.mock.timers.tick(1);
  assert.equal(checks, 2);
});

it('logs a failure, and checks again the next day', async (test) => {
  test.mock.timers.enable({ apis: ['setInterval'] });
  const logged = test.mock.method(console, 'error', () => {});
  rotateYearly({ rotateWhenDue: () => Promise.reject(new Error(`locked ${++checks}`)) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(logged.mock.callCount(), 1);
  test.mock.timers.tick(DAY);
  assert.equal(checks, 2);
});
