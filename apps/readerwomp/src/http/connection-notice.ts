import { connectProblemOf } from '@wompland/oidc-client';
import type { Context } from 'hono';

import { CONNECTION_SCOPES, missingFrom } from '../permissions.ts';
import type { Connection } from '../setup.ts';
import type { Html } from '../ui/layout.ts';
import { connectProblemNotice, notAllowedNotice } from '../ui/notices.ts';
import { connectFailureOf } from './connect-failure-of.ts';

/** What stands in the way of a connection that can do everything, if anything does. */
export function connectionNotice(
  c: Context,
  connection: Connection | undefined,
  issuer: string,
): Html | undefined {
  const failure = connectFailureOf(c);
  if (failure !== undefined) return connectProblemNotice(failure);
  const allowed =
    connectProblemOf(c) === 'not-allowed' ? [] : (connection?.scopes ?? CONNECTION_SCOPES);
  const missing = missingFrom(allowed);
  return missing.length === 0 ? undefined : notAllowedNotice(missing, issuer);
}
