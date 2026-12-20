import type { Run } from './run.ts';

/** How many list items the run's map blocks dropped because their step failed on them. Reused blocks did not run. */
export function droppedItems(run: Run): number {
  return Object.values(run.blocks)
    .filter((result) => result.status !== 'reused')
    .reduce(
      (total, result) => total + ('warnings' in result ? (result.warnings?.length ?? 0) : 0),
      0,
    );
}
