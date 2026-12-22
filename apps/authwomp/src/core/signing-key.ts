const DAY = 24 * 60 * 60_000;

/**
 * How long a key is published before it signs, and after another took over.
 * Womps fetch the keys at least every 10 minutes while they use them, and no
 * token lasts longer than an hour, so a day is ample for both.
 */
export const KEY_OVERLAP_MS = DAY;

/** How long a key signs before AuthWomp replaces it by itself. */
export const KEY_LIFETIME_MS = 365 * DAY;

/**
 * - `next`: published, so that every womp knows it before it signs anything.
 * - `active`: signs. There is always exactly one.
 * - `retiring`: published until every token it signed has expired.
 * - `retired`: no longer published, kept to recognize old sign-out hints.
 */
export type SigningKeyState = 'next' | 'active' | 'retiring' | 'retired';

export interface ScheduledKey {
  kid: string;
  /** Milliseconds since the epoch. */
  signsFrom: number;
}

export type SigningKeyStatus<Key extends ScheduledKey> = Key & {
  state: SigningKeyState;
  /** When the key after this one takes over, if there is one. */
  replacedAt?: number;
};

/** What each key is for at `now`. It follows from the times alone. */
export function statusOfKeys<Key extends ScheduledKey>(
  keys: Key[],
  now: number,
): SigningKeyStatus<Key>[] {
  const oldestFirst = keys.toSorted((a, b) => a.signsFrom - b.signsFrom);
  return oldestFirst.map((key, index) => {
    const replacedAt = oldestFirst[index + 1]?.signsFrom;
    if (replacedAt === undefined) return { ...key, state: key.signsFrom > now ? 'next' : 'active' };
    return { ...key, replacedAt, state: stateOf(key.signsFrom, replacedAt, now) };
  });
}

/** Whether the key that signs has done so for its whole lifetime. */
export function isRotationDue(keys: ScheduledKey[], now: number): boolean {
  const active = statusOfKeys(keys, now).find(({ state }) => state === 'active');
  return active !== undefined && active.signsFrom + KEY_LIFETIME_MS <= now;
}

function stateOf(signsFrom: number, replacedAt: number, now: number): SigningKeyState {
  if (signsFrom > now) return 'next';
  if (replacedAt > now) return 'active';
  return replacedAt + KEY_OVERLAP_MS > now ? 'retiring' : 'retired';
}
