/** Tells the time. Tests pass one that runs faster. */
export type Clock = () => Date;

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** How long RiverWomp may take to read every feed of a list for the first time. */
const FIRST_READING_MS = 10 * MINUTE_MS;

/** Whether the first posts of a list that RiverWomp follows since `followedAt` can still be on their way. */
export function isNewlyFollowed(followedAt: Date | undefined, now: Date): boolean {
  return followedAt !== undefined && now.getTime() - followedAt.getTime() < FIRST_READING_MS;
}
