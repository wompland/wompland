import { untraced } from '@wompland/telemetry';
import { setTimeout as delay } from 'node:timers/promises';

import type { PersonId } from '../person.ts';
import type { Syncs } from '../syncs.ts';

/** Syncs someone's posts, and waits for that no longer than `ms`. It goes on after that. */
export async function syncForAWhile(
  syncs: Pick<Syncs, 'sync'>,
  person: PersonId,
  ms: number,
): Promise<void> {
  const sync = untraced(() => syncs.sync(person));
  await Promise.race([sync, delay(ms, undefined, { ref: false })]);
}
