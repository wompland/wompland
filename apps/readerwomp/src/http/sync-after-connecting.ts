import type { Store } from '../db/store.ts';
import type { SyncState } from '../db/syncs.ts';
import type { PersonId } from '../person.ts';
import type { Syncs } from '../syncs.ts';
import { syncForAWhile } from './sync-for-a-while.ts';

const WAIT_MS = 8_000;

type Failures = Pick<SyncState, 'opmlWomp' | 'riverWomp'>;

/** Whether AuthWomp has ended the connection, as far as the last sync knows. */
export function hasEnded(failures: Failures): boolean {
  return problemsOf(failures).includes('disconnected');
}

/**
 * Syncs someone whose connection was refused and who has a new one since. Otherwise the page they
 * come back to would still say what was wrong with the old one.
 */
export async function syncAfterConnecting(
  { setups, syncs: states }: Pick<Store, 'setups' | 'syncs'>,
  syncs: Pick<Syncs, 'sync'>,
  person: PersonId,
): Promise<void> {
  const { triedAt, ...failures } = states.state(person);
  const { connection } = setups.of(person);
  if (triedAt === undefined || connection === undefined || connection.connectedAt <= triedAt)
    return;
  const isRefused = hasEnded(failures) || problemsOf(failures).includes('not-allowed');
  if (isRefused) await syncForAWhile(syncs, person, WAIT_MS);
}

function problemsOf({ opmlWomp, riverWomp }: Failures) {
  return [opmlWomp?.problem, riverWomp?.problem];
}
