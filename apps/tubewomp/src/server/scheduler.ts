import type { Pipe } from '../core/pipe.ts';
import type { Run } from '../core/run.ts';
import type { Runner } from './runner.ts';
import type { Store } from './store.ts';

/** True when a schedule trigger's interval has passed since the pipe's last run started. */
export function isScheduleDue(pipe: Pipe, lastRun: Run | undefined, now: Date): boolean {
  const lastStart = lastRun?.startedAt === undefined ? 0 : Date.parse(lastRun.startedAt);
  return pipe.triggers.some(
    (trigger) =>
      trigger.type === 'schedule' && now.getTime() - lastStart >= trigger.everyMinutes * 60_000,
  );
}

/** The schedule trigger dispatcher. Returns a function that stops it. */
export function startScheduler(store: Store, runner: Runner, intervalMs: number): () => void {
  const tick = () => {
    for (const pipe of store.listAllPipes()) {
      const [lastRun] = store.listRuns(pipe.id, 1);
      if (isScheduleDue(pipe, lastRun, new Date())) {
        runner.request(pipe.id, 'schedule').catch((error: unknown) => {
          console.error(`Scheduled run of pipe ${pipe.id} failed`, error);
        });
      }
    }
  };
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}
