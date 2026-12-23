import { DAY_MS } from '../time.ts';

/** Tells days and times as the person's clock does. */
export class Calendar {
  readonly #today: string;
  readonly #yesterday: string;
  readonly #key: Intl.DateTimeFormat;
  readonly #day: Intl.DateTimeFormat;
  readonly #dayOfOtherYear: Intl.DateTimeFormat;
  readonly #time: Intl.DateTimeFormat;
  readonly #moment: Intl.DateTimeFormat;

  constructor(timeZone: string, now: Date) {
    const day = { weekday: 'long', month: 'long', day: 'numeric' } as const;
    // This locale writes a date as 2026-12-22.
    this.#key = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' });
    this.#day = new Intl.DateTimeFormat('en-US', { timeZone, ...day });
    this.#dayOfOtherYear = new Intl.DateTimeFormat('en-US', { timeZone, ...day, year: 'numeric' });
    this.#time = new Intl.DateTimeFormat('en-US', { timeZone, timeStyle: 'short' });
    this.#moment = new Intl.DateTimeFormat('en-US', {
      timeZone,
      dateStyle: 'long',
      timeStyle: 'short',
    });
    this.#today = this.dayKey(now);
    this.#yesterday = this.dayKey(new Date(now.getTime() - DAY_MS));
  }

  /** The same for two moments of one day, such as 2026-12-22. */
  dayKey(date: Date): string {
    return this.#key.format(date);
  }

  /** The date is always in it, because a page can stay open past midnight. */
  dayName(date: Date): string {
    const key = this.dayKey(date);
    if (key === this.#today) return `Today, ${this.#day.format(date)}`;
    if (key === this.#yesterday) return `Yesterday, ${this.#day.format(date)}`;
    const isThisYear = key.slice(0, 4) === this.#today.slice(0, 4);
    return (isThisYear ? this.#day : this.#dayOfOtherYear).format(date);
  }

  /** Such as 3:42 PM. */
  time(date: Date): string {
    return this.#time.format(date);
  }

  /** Such as December 22, 2026 at 3:42 PM. */
  moment(date: Date): string {
    return this.#moment.format(date);
  }
}

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
