import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@wompland/telemetry';

/** Together below the 10 seconds after which Docker kills the container, so the store closes first. */
const REQUESTS_DEADLINE_MS = 3_000;
const TELEMETRY_DEADLINE_MS = 5_000;

/** The parts of a running womp that need to end well. */
export interface Womp {
  server: { close(done: () => void): unknown };
  /** Ends what the womp does without a request. It is waited for without a deadline. */
  stopWork?: () => unknown;
  stopTelemetry: (() => Promise<void>) | undefined;
  store?: { close(): void };
}

/** Stops the womp on the first SIGTERM, which Docker sends, or SIGINT. */
export function onShutdown(womp: Womp): void {
  let stopping = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      log.info(`${signal}: shutting down`);
      void shutDown(womp);
    });
  }
}

/** Finishes open requests and sends pending telemetry first, but waits for neither forever. */
async function shutDown({ server, stopWork, stopTelemetry, store }: Womp): Promise<void> {
  const requestsDone = new Promise<void>((resolve) => server.close(resolve));
  await Promise.all([Promise.race([requestsDone, delay(REQUESTS_DEADLINE_MS)]), stopWork?.()]);
  // What telemetry could not send is lost, but must not keep the store open.
  const telemetrySent = Promise.resolve(stopTelemetry?.()).catch(() => undefined);
  await Promise.race([telemetrySent, delay(TELEMETRY_DEADLINE_MS)]);
  store?.close();
  process.exit(0);
}
