import { log } from '@wompland/telemetry';

import { ListsError, type ListsProblem } from '../opml-lists.ts';

/** Any other error is a fault of ReaderWomp's own. A failure of OpmlWomp is logged here, once. */
export function listsProblemOf(error: unknown): ListsProblem {
  if (!(error instanceof ListsError)) throw error;
  if (error.problem === 'unavailable') log.error('OpmlWomp could not be used', error);
  return error.problem;
}
