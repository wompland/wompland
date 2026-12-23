import type { RiverListReading } from '@wompland/domain';

import type { ListRow } from './db/store.ts';

/**
 * What a river says when OpmlWomp has no list for RiverWomp at an address. It is the same for a
 * list that does not exist, one that is not shared, and one that belongs to someone else.
 */
export const LIST_NOT_FOUND =
  'OpmlWomp has no list at this address that RiverWomp can read for you. If it is your own private list, let RiverWomp read it, on the list’s page in OpmlWomp.';

/** What the owner of a private list is told once RiverWomp may not read it any more. */
export const LIST_NO_LONGER_SHARED =
  'RiverWomp may not read this list any more. It is no longer shared with RiverWomp, or it was deleted or got another address. To bring the river back, let RiverWomp read the list, on its page in OpmlWomp.';

const NOT_FOUND = new Set([LIST_NOT_FOUND, LIST_NO_LONGER_SHARED]);

/** How the latest reading of a list went, for the person whose river shows it. */
export function listReading(list: ListRow | undefined): RiverListReading {
  if (!list?.whenChecked) return { state: 'unread' };
  const { errorString } = list;
  if (errorString === null) return { state: 'read' };
  if (NOT_FOUND.has(errorString)) return { state: 'not-found', message: errorString };
  return { state: 'failed', message: `Could not read the list: ${errorString}` };
}
