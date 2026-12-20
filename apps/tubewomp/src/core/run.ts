import type { Fingerprint } from './fingerprint.ts';
import { blockDefinitions, pipeFingerprint } from './fingerprint.ts';
import type { Value } from './formats/index.ts';
import type { BlockId, Pipe, PipeId, Trigger } from './pipe.ts';
import type { PortName } from './ports.ts';

export type RunId = string;
/** `run-all` is a manual run that ignores stopWhenUnchanged, so every block runs. */
export type RunCause = 'manual' | 'run-all' | Trigger['type'];
/** `stopped` is a run that a person ended early. */
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped';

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
  /** The run started after this block, and took what it gave in an earlier run. */
  | ({ status: 'reused' } & BlockOutputs)
  | { status: 'failed'; error: string }
  /** An upstream block failed. */
  | { status: 'skipped' }
  /** An upstream block was unchanged, so this block kept its previous result. */
  | { status: 'halted' };

export type BlockStatus = BlockResult['status'];

const SUCCESSFUL_STATUSES: readonly BlockStatus[] = ['succeeded', 'unchanged', 'reused', 'halted'];

/** How far a map block has got through its list. */
export interface ItemProgress {
  total: number;
  /** Items finished so far, dropped ones included. */
  done: number;
  dropped: number;
}

export type BlockProgress =
  { status: 'waiting' } | { status: 'running'; items?: ItemProgress } | { status: BlockStatus };

/** How far a run under way has got. */
export interface RunProgress {
  runId: RunId;
  cause: RunCause;
  elapsedSeconds: number;
  /** The run fails when it takes longer than this. */
  limitSeconds: number;
  blocks: Record<BlockId, BlockProgress>;
}

export interface Run {
  id: RunId;
  pipeId: PipeId;
  cause: RunCause;
  status: RunStatus;
  /** The pipe's fingerprint when it ran. Runs stored before it was recorded lack it. */
  pipeFingerprint?: Fingerprint;
  /** Each block's definition when the pipe ran. Runs stored before it was recorded lack it. */
  blockDefinitions?: Record<BlockId, Fingerprint>;
  startedAt?: string;
  finishedAt?: string;
  /** Why the whole run failed, such as an invalid pipe or no time left. A failed block has its own error. */
  error?: string;
  blocks: Record<BlockId, BlockResult>;
}

/** The moves a run can make: queued → running → succeeded | failed | stopped. */
const NEXT_STATUSES: Record<RunStatus, RunStatus[]> = {
  queued: ['running'],
  running: ['succeeded', 'failed', 'stopped'],
  succeeded: [],
  failed: [],
  stopped: [],
};

function assertCanBecome(run: Run, status: RunStatus): void {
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
    blockDefinitions: blockDefinitions(pipe),
    blocks: {},
  };
}

export function startedRun(run: Run, at: string): Run {
  assertCanBecome(run, 'running');
  return { ...run, status: 'running', startedAt: at };
}

/** A run succeeds when every block succeeded, was unchanged or reused, or was halted by one that was unchanged. */
export function finishedRun(run: Run, blocks: Record<BlockId, BlockResult>, at: string): Run {
  const allSucceeded = Object.values(blocks).every((result) =>
    SUCCESSFUL_STATUSES.includes(result.status),
  );
  const status = allSucceeded ? 'succeeded' : 'failed';
  assertCanBecome(run, status);
  return { ...run, status, blocks, finishedAt: at };
}

/** A run cut short: by a person, or with an error because it ran out of time. */
export function cutShortRun(
  run: Run,
  blocks: Record<BlockId, BlockResult>,
  at: string,
  error?: string,
): Run {
  const status = error === undefined ? 'stopped' : 'failed';
  assertCanBecome(run, status);
  const ended: Run = { ...run, status, blocks, finishedAt: at };
  return error === undefined ? ended : { ...ended, error };
}

export function abortedRun(run: Run, error: string, at: string): Run {
  assertCanBecome(run, 'failed');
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
