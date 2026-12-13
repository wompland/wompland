import { DAY, HOUR, MINUTE } from '../time.ts';
import type { IsoDate } from '../types.ts';

const UNITS = [
  ['day', DAY],
  ['hour', HOUR],
  ['minute', MINUTE],
] as const;

const format = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/** `5 minutes ago`, in the largest unit that fits. */
export function timeAgo(when: IsoDate, now: Date): string {
  const elapsed = now.getTime() - Date.parse(when);
  const unit = UNITS.find(([, length]) => elapsed >= length);
  if (!unit) return 'just now';
  const [name, length] = unit;
  return format.format(-Math.floor(elapsed / length), name);
}
