import type { IsoDate } from './types.ts';

/** Durations in milliseconds. */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function earlier(a: IsoDate, b: IsoDate): IsoDate {
  return a < b ? a : b;
}
