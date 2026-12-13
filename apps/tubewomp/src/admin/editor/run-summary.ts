import { droppedItems } from '../../core/dropped-items.ts';
import type { Run } from '../../core/run.ts';

/** How a run ended, in a sentence or two. */
export function runSummary(run: Run): string {
  if (run.status !== 'succeeded') {
    const errors = Object.entries(run.blocks).flatMap(([id, result]) =>
      result.status === 'failed' ? [`${id}: ${result.error}`] : [],
    );
    return [`Run ${run.status}`, ...(run.error ? [run.error] : []), ...errors].join('. ') + '.';
  }
  const unchanged = Object.entries(run.blocks).flatMap(([id, result]) =>
    result.status === 'unchanged' ? [id] : [],
  );
  const dropped = droppedItems(run);
  const summary = `Run ${run.status}${dropped === 0 ? '' : `, ${dropped.toLocaleString()} dropped`}.`;
  if (unchanged.length === 0) return summary;
  return `${summary} Stopped after ${unchanged.join(', ')}: unchanged since the last run.`;
}
