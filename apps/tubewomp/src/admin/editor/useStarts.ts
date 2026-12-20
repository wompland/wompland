import { useEffect, useState } from 'react';
import type { BlockId, PipeDraft } from '../../core/pipe.ts';
import type { Run } from '../../core/run.ts';
import { api } from '../api.ts';

const DELAY_MS = 150;

/** The blocks a run of the draft could start from, refreshed after each edit and each run. */
export function useStarts(
  pipeId: string,
  draft: PipeDraft,
  lastRun: Run | undefined,
): ReadonlySet<BlockId> {
  const [starts, setStarts] = useState<ReadonlySet<BlockId>>(new Set());
  const key = JSON.stringify({
    ...draft,
    blocks: draft.blocks.map((block) => ({ ...block, position: { x: 0, y: 0 } })),
  });
  const lastRunId = lastRun?.id;
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api.possibleStarts(pipeId, JSON.parse(key) as PipeDraft).then(
        (ids) => current && setStarts(new Set(ids)),
        () => current && setStarts(new Set()), // The analysis says what is wrong with the draft.
      );
    }, DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [pipeId, key, lastRunId]);
  return starts;
}
