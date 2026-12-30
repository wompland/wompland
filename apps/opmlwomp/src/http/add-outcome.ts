import type { AddOutcome } from '../db/lists.ts';

/** Carries an outcome to the list's page, which `outcomeIn` reads. */
export function outcomeQuery({ changed, filed, included, added }: AddOutcome): string {
  return `changed=${changed}&filed=${filed}&included=${included}&added=${added}`;
}

/** What the page before this one did, if it gave the list something. */
export function outcomeIn(query: Record<string, string | undefined>): AddOutcome | undefined {
  const { changed, filed = '', included = '', added = '' } = query;
  if (![filed, included, added].every((count) => /^\d{1,4}$/.test(count))) return undefined;
  return {
    changed: changed === 'true',
    filed: Number(filed),
    included: Number(included),
    added: Number(added),
  };
}
