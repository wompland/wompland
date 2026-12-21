import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { KEY_OVERLAP_MS, statusOfKeys } from './signing-key.ts';

const TAKEOVER = 10 * KEY_OVERLAP_MS;
const KEYS = [
  { kid: 'new', signsFrom: TAKEOVER },
  { kid: 'old', signsFrom: 0 },
];

function statesAt(now: number): string[] {
  return statusOfKeys(KEYS, now).map(({ kid, state }) => `${kid} ${state}`);
}

describe('statusOfKeys', () => {
  it('lets the old key sign until the new one takes over', () => {
    assert.deepEqual(statesAt(TAKEOVER - 1), ['old active', 'new next']);
    assert.deepEqual(statesAt(TAKEOVER), ['old retiring', 'new active']);
  });

  it('retires the old key a day after that', () => {
    assert.deepEqual(statesAt(TAKEOVER + KEY_OVERLAP_MS - 1), ['old retiring', 'new active']);
    assert.deepEqual(statesAt(TAKEOVER + KEY_OVERLAP_MS), ['old retired', 'new active']);
  });
});
