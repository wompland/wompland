import { blockDefinitions, pipeFingerprint } from './fingerprint.ts';
import type { BlockId, PipeDraft } from './pipe.ts';
import type { BlockResult, Run } from './run.ts';

export type ReusedResults = Record<BlockId, BlockResult & { status: 'reused' }>;

/**
 * What every block that a run from `start` leaves alone gave in `base`, or
 * undefined when one of them has changed since or gave nothing. They all come
 * from one run, so they fit together.
 */
export function reusedResults(
  pipe: PipeDraft,
  start: BlockId,
  base: Run | undefined,
): ReusedResults | undefined {
  const rerun = blocksFrom(pipe, start);
  const kept = pipe.blocks.map((block) => block.id).filter((id) => !rerun.has(id));
  const definitions = blockDefinitions(pipe);
  const samePipe = base?.pipeFingerprint === pipeFingerprint(pipe);
  const reused: ReusedResults = {};
  for (const id of kept) {
    const result = base?.blocks[id];
    const unedited = samePipe || base?.blockDefinitions?.[id] === definitions[id];
    if (result === undefined || !('outputs' in result) || !unedited) return undefined;
    reused[id] = { ...result, status: 'reused' };
  }
  return reused;
}

/** The blocks that a run could start from, given the results of `base`. */
export function possibleStarts(pipe: PipeDraft, base: Run | undefined): BlockId[] {
  return pipe.blocks
    .map((block) => block.id)
    .filter((id) => reusedResults(pipe, id, base) !== undefined);
}

/** `start` and every block downstream of it. */
function blocksFrom(pipe: PipeDraft, start: BlockId): Set<BlockId> {
  const found = new Set([start]);
  // A set's iteration also visits what is added to it on the way.
  for (const id of found) {
    for (const edge of pipe.edges) if (edge.from.block === id) found.add(edge.to.block);
  }
  return found;
}
