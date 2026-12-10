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
