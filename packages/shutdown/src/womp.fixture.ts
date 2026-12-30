import { setTimeout as delay } from 'node:timers/promises';
import { log } from '@wompland/telemetry';
import { onShutdown } from './on-shutdown.ts';

/** A womp for the tests, which says what it does. Its telemetry fails. */
onShutdown({
  server: {
    close: (done) => {
      log.info('no new requests');
      setTimeout(() => {
        log.info('requests done');
        done();
      }, 50);
    },
  },
  stopWork: async () => {
    await delay(100);
    log.info('work done');
  },
  stopTelemetry: () => {
    log.info('telemetry fails');
    return Promise.reject(new Error('The collector is gone'));
  },
  store: { close: () => log.info('store closed') },
});
// The test sends a signal once it reads this.
log.info('ready');
setInterval(() => undefined, 1_000);
