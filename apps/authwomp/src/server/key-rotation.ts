import { log } from '@wompland/telemetry';
import type { SigningKeys } from './keys.ts';

const CHECK_INTERVAL_MS = 24 * 60 * 60_000;

/** Checks now and every day whether the signing key has to be rotated. Does not keep the process running. */
export function rotateYearly(keys: Pick<SigningKeys, 'rotateWhenDue'>): void {
  const check = () => {
    // A failure is only logged, because the next check tries again and the old key goes on signing.
    keys
      .rotateWhenDue()
      .catch((error: unknown) => log.error('Could not rotate the signing key', error));
  };
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}
