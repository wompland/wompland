import { hashOfPassword } from '../app-passwords.ts';
import { MINUTE_MS, SECOND_MS, type Clock } from '../time.ts';

const WINDOW_MS = 10 * MINUTE_MS;
const WRONG_PASSWORDS_PER_WINDOW = 10;
/** So that someone with many addresses cannot fill the memory. */
const ADDRESSES = 10_000;

interface Failures {
  since: number;
  /** Hashes, so that no password stays in memory. */
  passwords: Set<string>;
}

/**
 * Limits how many different wrong passwords one address can try. It never counts by person, because
 * then a stranger could lock someone out of their own apps. The same wrong password counts once: an
 * app whose password was revoked sends it for ever, and shares its address with the person's others.
 */
export class SignInLimit {
  private readonly clock: Clock;
  private readonly failures = new Map<string, Failures>();

  constructor(clock: Clock) {
    this.clock = clock;
  }

  /** How long the address has to wait before it may try a password. */
  secondsToWait(address: string): number | undefined {
    const failures = this.recent(address);
    if (failures === undefined || failures.passwords.size < WRONG_PASSWORDS_PER_WINDOW) {
      return undefined;
    }
    return Math.ceil((failures.since + WINDOW_MS - this.clock().getTime()) / SECOND_MS);
  }

  noteWrong(address: string, password: string): void {
    const failures = this.recent(address) ?? {
      since: this.clock().getTime(),
      passwords: new Set<string>(),
    };
    failures.passwords.add(hashOfPassword(password));
    this.failures.set(address, failures);
    const [oldest] = this.failures.keys();
    if (this.failures.size > ADDRESSES) this.failures.delete(oldest!);
  }

  private recent(address: string): Failures | undefined {
    const failures = this.failures.get(address);
    if (failures === undefined || this.clock().getTime() - failures.since < WINDOW_MS) {
      return failures;
    }
    this.failures.delete(address);
    return undefined;
  }
}
