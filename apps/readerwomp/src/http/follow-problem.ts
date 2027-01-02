import { log } from '@wompland/telemetry';

import { notice } from '@wompland/pages';
import { ListsError } from '../opml-lists.ts';
import { RiverError } from '../rivers.ts';
import type { Html } from '../ui/layout.ts';
import { listsProblemText, riverProblemText } from '../ui/notices.ts';

export interface FollowProblem {
  notice: Html;
  /** Whether the connection has ended. */
  hasEnded: boolean;
  /** Whether AuthWomp does not allow it. */
  isRefusal: boolean;
}

/** Why a list could not be followed. Any other error is a fault of ReaderWomp's own. */
export function followProblemOf(error: unknown): FollowProblem {
  if (!(error instanceof RiverError || error instanceof ListsError)) throw error;
  log.error('A list could not be followed', error);
  const text =
    error instanceof RiverError ? riverProblemText(error.problem) : listsProblemText(error.problem);
  return {
    notice: notice(text),
    hasEnded: error.problem === 'disconnected',
    isRefusal: error.problem === 'not-allowed',
  };
}
