import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Pipe } from '../core/pipe.ts';
import { queuedRun, startedRun } from '../core/run.ts';
import { isScheduleDue } from './scheduler.ts';

const pipe: Pipe = {
  id: 'p',
  name: 'p',
  blocks: [],
  edges: [],
  triggers: [{ type: 'schedule', everyMinutes: 10 }],
};
const ranAt = (iso: string) => startedRun(queuedRun('r', pipe, 'schedule'), iso);

describe('isScheduleDue', () => {
  it('is due when the pipe never ran', () => {
    assert.equal(isScheduleDue(pipe, undefined, new Date()), true);
  });

  it('waits until the interval has passed', () => {
    const run = ranAt('2026-12-10T10:00:00Z');
    assert.equal(isScheduleDue(pipe, run, new Date('2026-12-10T10:09:59Z')), false);
    assert.equal(isScheduleDue(pipe, run, new Date('2026-12-10T10:10:00Z')), true);
  });

  it('is never due without a schedule trigger', () => {
    assert.equal(isScheduleDue({ ...pipe, triggers: [] }, undefined, new Date()), false);
  });
});
