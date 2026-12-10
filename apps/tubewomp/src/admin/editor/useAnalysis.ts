import { useEffect, useState } from 'react';
import type { PipeAnalysis } from '../../core/analyze.ts';
import type { PipeDraft } from '../../core/pipe.ts';
import { api } from '../api.ts';

const DELAY_MS = 150;
const EMPTY: PipeAnalysis = { ports: {}, order: [], issues: [] };

/** Ports and issues for the draft from the server, refreshed shortly after each edit. */
export function useAnalysis(draft: PipeDraft): PipeAnalysis {
  const [analysis, setAnalysis] = useState(EMPTY);
  const key = JSON.stringify({
    ...draft,
    blocks: draft.blocks.map((block) => ({ ...block, position: { x: 0, y: 0 } })),
  });
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api.analyze(JSON.parse(key) as PipeDraft).then(
        (next) => current && setAnalysis(next),
        (error: unknown) =>
          current &&
          setAnalysis({
            ...EMPTY,
            issues: [{ message: `Cannot check the pipe: ${String(error)}` }],
          }),
      );
    }, DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);
  return analysis;
}
