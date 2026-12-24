const FORMAT = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

/** Such as `24 Dec 2026, 17:01 UTC`. */
export const moment = (date: Date) => `${FORMAT.format(date)} UTC`;

/** Such as `1.4 seconds`. */
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;
