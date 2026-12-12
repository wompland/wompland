import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RunLog } from './run-log.ts';

describe('RunLog', () => {
  it('keeps the newest thousand lines', () => {
    const log = new RunLog();
    for (let i = 1; i <= 1500; i += 1) log.add(`line ${i}`);
    const lines = log.after(0);
    assert.equal(lines.length, 1000);
    assert.equal(lines[0]?.text, 'line 501');
    assert.equal(lines.at(-1)?.text, 'line 1500');
  });

  it('numbers the lines of a later log after those of an earlier one', () => {
    const earlier = new RunLog();
    earlier.add('a');
    const later = new RunLog();
    later.add('b');
    assert.equal(later.after(earlier.after(0)[0]?.seq ?? Infinity).length, 1);
  });
});
