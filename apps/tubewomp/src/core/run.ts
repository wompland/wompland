import type { Value } from './formats/index.ts';
import type { BlockId, PipeId, Trigger } from './pipe.ts';
import type { PortName } from './ports.ts';

export type RunId = string;
export type RunCause = 'manual' | Trigger['type'];
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export type BlockResult =
  /** `warnings` lists the items a map block dropped because its step failed on them. */
  | { status: 'succeeded'; outputs: Record<PortName, Value>; warnings?: string[] }
  | { status: 'failed'; error: string }
  | { status: 'skipped' };

export interface Run {
  id: RunId;
  pipeId: PipeId;
  cause: RunCause;
  status: RunStatus;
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

export function queuedRun(id: RunId, pipeId: PipeId, cause: RunCause): Run {
  return { id, pipeId, cause, status: 'queued', blocks: {} };
}

export function startedRun(run: Run, at: string): Run {
  moveTo(run, 'running');
  return { ...run, status: 'running', startedAt: at };
}

/** A run succeeds only when every block did. */
export function finishedRun(run: Run, blocks: Record<BlockId, BlockResult>, at: string): Run {
  const allSucceeded = Object.values(blocks).every((result) => result.status === 'succeeded');
  const status = allSucceeded ? 'succeeded' : 'failed';
  moveTo(run, status);
  return { ...run, status, blocks, finishedAt: at };
}

export function abortedRun(run: Run, error: string, at: string): Run {
  moveTo(run, 'failed');
  return { ...run, status: 'failed', error, finishedAt: at };
}
