import { connectProblemOf } from '@wompland/oidc-client';
import type { Context } from 'hono';

import type { ConnectFailure } from '../ui/notices.ts';

/** Why the person just came back without a connection, when no permission has to do with it. */
export function connectFailureOf(c: Context): ConnectFailure | undefined {
  const problem = connectProblemOf(c);
  return problem === 'not-allowed' || problem === 'needs-person' ? undefined : problem;
}
