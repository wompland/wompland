import { log } from '@wompland/telemetry';

const DAY_MS = 24 * 60 * 60_000;

/** Does something now and every day. Does not keep the process running. */
export function everyDay(task: () => Promise<void>, failure: string): void {
  // A failure is only logged, because the next day tries again.
  const run = () => void task().catch((error: unknown) => log.error(failure, error));
  run();
  setInterval(run, DAY_MS).unref();
}
