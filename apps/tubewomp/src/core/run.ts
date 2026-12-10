import type { Fingerprint } from './fingerprint.ts';
import { pipeFingerprint } from './fingerprint.ts';
import type { Value } from './formats/index.ts';
import type { BlockId, Pipe, PipeId, Trigger } from './pipe.ts';
import type { PortName } from './ports.ts';

export type RunId = string;
/** `run-all` is a manual run that ignores stopWhenUnchanged, so every block runs. */
export type RunCause = 'manual' | 'run-all' | Trigger['type'];
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

/**
 * `warnings` lists the items a map block dropped because its step failed on
 * them. `fingerprint` is the fingerprint of `outputs`.
 */
interface BlockOutputs {
  outputs: Record<PortName, Value>;
  fingerprint: Fingerprint;
  warnings?: string[];
}

export type BlockResult =
  | ({ status: 'succeeded' } & BlockOutputs)
  /** A block that stops when unchanged gave the same outputs as in the previous comparable run. */
  | ({ status: 'unchanged' } & BlockOutputs)
  | { status: 'failed'; error: string }
  /** An upstream block failed. */
  | { status: 'skipped' }
  /** An upstream block was unchanged, so this block kept its previous result. */
  | { status: 'halted' };

export type BlockStatus = BlockResult['status'];

const SUCCESSFUL_STATUSES: readonly BlockStatus[] = ['succeeded', 'unchanged', 'halted'];

export interface Run {
  id: RunId;
  pipeId: PipeId;
  cause: RunCause;
  status: RunStatus;
  /** The pipe's fingerprint when it ran. Runs stored before it was recorded lack it. */
  pipeFingerprint?: Fingerprint;
  startedAt?: string;
  finishedAt?: string;
  /** Why the whole run failed before any block ran, such as an invalid pipe. */
  error?: string;
  blocks: Record<BlockId, BlockResult>;
}

/** The moves a run can make: queued → running → succeeded | failed. */
const NEXT_STATUSES: Record<RunStatus, RunStatus[]> = {
  queued: ['running'],
  running: ['succeeded', 'failed'],
  succeeded: [],
  failed: [],
};

function moveTo(run: Run, status: RunStatus): void {
  if (!NEXT_STATUSES[run.status].includes(status)) {
    throw new Error(`Run ${run.id} cannot go from ${run.status} to ${status}`);
  }
}

export function queuedRun(id: RunId, pipe: Pipe, cause: RunCause): Run {
  return {
    id,
    pipeId: pipe.id,
    cause,
    status: 'queued',
    pipeFingerprint: pipeFingerprint(pipe),
    blocks: {},
  };
}

export function startedRun(run: Run, at: string): Run {
  moveTo(run, 'running');
  return { ...run, status: 'running', startedAt: at };
}

/** A run succeeds when every block succeeded, was unchanged, or was halted by one that was. */
export function finishedRun(run: Run, blocks: Record<BlockId, BlockResult>, at: string): Run {
  const allSucceeded = Object.values(blocks).every((result) =>
    SUCCESSFUL_STATUSES.includes(result.status),
  );
  const status = allSucceeded ? 'succeeded' : 'failed';
  moveTo(run, status);
  return { ...run, status, blocks, finishedAt: at };
}

export function abortedRun(run: Run, error: string, at: string): Run {
  moveTo(run, 'failed');
  return { ...run, status: 'failed', error, finishedAt: at };
}

/** The fingerprint of each block in the run that produced outputs. */
export function blockFingerprints(run: Run): Record<BlockId, Fingerprint> {
  return Object.fromEntries(
    Object.entries(run.blocks).flatMap(([id, result]) =>
      'fingerprint' in result ? [[id, result.fingerprint]] : [],
    ),
  );
}
