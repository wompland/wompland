import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { abortedRun, finishedRun, queuedRun, startedRun } from './run.ts';

const at = '2026-12-10T00:00:00.000Z';

describe('run status', () => {
  it('succeeds when every block succeeded', () => {
    const run = startedRun(queuedRun('r', 'p', 'manual'), at);
    const finished = finishedRun(run, { a: { status: 'succeeded', outputs: {} } }, at);
    assert.equal(finished.status, 'succeeded');
  });

  it('fails when a block failed or was skipped', () => {
    const run = startedRun(queuedRun('r', 'p', 'manual'), at);
    const blocks = { a: { status: 'failed', error: 'x' }, b: { status: 'skipped' } } as const;
    assert.equal(finishedRun(run, blocks, at).status, 'failed');
  });

  it('refuses to finish a run that never started', () => {
    assert.throws(
      () => finishedRun(queuedRun('r', 'p', 'manual'), {}, at),
      /cannot go from queued to succeeded/,
    );
  });

  it('refuses to restart a finished run', () => {
    const failed = abortedRun(startedRun(queuedRun('r', 'p', 'manual'), at), 'boom', at);
    assert.throws(() => startedRun(failed, at), /cannot go from failed to running/);
  });
});
