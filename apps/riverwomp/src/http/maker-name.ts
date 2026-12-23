import type { Config } from '../config.ts';
import type { River } from '../db/store.ts';

/**
 * What to call the womp that made a river, or undefined when its owner did. The client id
 * comes from a token that AuthWomp signed, and only the operator's settings give it a name,
 * so no womp can pass for another. One that is not in the settings goes by the host that
 * AuthWomp registered it at.
 */
export function makerName(
  { riverMakers }: Pick<Config, 'riverMakers'>,
  { madeBy }: River,
): string | undefined {
  if (madeBy === null) return undefined;
  const known = riverMakers.find(({ clientId }) => clientId === madeBy);
  return known?.name ?? (URL.parse(madeBy)?.host || 'another app');
}
