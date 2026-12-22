import assert from 'node:assert/strict';
import { beforeEach, it } from 'node:test';
import { everyDay } from './every-day.ts';

const DAY = 24 * 60 * 60_000;
let runs: number;

beforeEach(() => {
  runs = 0;
});

it('runs at start, and then once a day', (test) => {
  test.mock.timers.enable({ apis: ['setInterval'] });
  everyDay(() => Promise.resolve(void runs++), 'Could not run');
  assert.equal(runs, 1);
  test.mock.timers.tick(DAY - 1);
  assert.equal(runs, 1);
  test.mock.timers.tick(1);
  assert.equal(runs, 2);
});

it('logs a failure, and runs again the next day', async (test) => {
  test.mock.timers.enable({ apis: ['setInterval'] });
  const logged = test.mock.method(console, 'error', () => {});
  everyDay(() => Promise.reject(new Error(`locked ${++runs}`)), 'Could not run');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(logged.mock.callCount(), 1);
  test.mock.timers.tick(DAY);
  assert.equal(runs, 2);
});
