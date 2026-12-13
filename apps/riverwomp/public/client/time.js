// @ts-check
/**
 * FeedLand's relative times, in the reader's own time zone: the short ones the
 * blogroll shows ("now", "5 mins", "3 hrs", "Tue", "Nov 12", "Feb 2025") and the long
 * ones under each river item ("5 minutes", "Yesterday at 3:04 PM", "Tuesday at
 * 3:04 PM", "November 12", "February 2025").
 */

export const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const weekdayLong = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const monthDayLong = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' });
const monthYearLong = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
});

/**
 * @param {number} count
 * @param {string} unit
 */
const plural = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`;

/**
 * @param {Date} when
 * @param {Date} now
 * @returns {string}
 */
export function relativeTime(when, now) {
  const elapsed = now.getTime() - when.getTime();
  if (elapsed < MINUTE) return 'now';
  if (elapsed < HOUR) return plural(Math.floor(elapsed / MINUTE), 'min');
  if (elapsed < DAY) return plural(Math.floor(elapsed / HOUR), 'hr');
  return calendarTime(when, now, elapsed);
}

/**
 * The blogroll's row form gives back one character on the longest string.
 *
 * @param {Date} when
 * @param {Date} now
 */
export function shortRelativeTime(when, now) {
  return relativeTime(when, now).replace(/ mins$/, ' min');
}

/**
 * Yesterday shows as a date, not a weekday, as it does in FeedLand.
 *
 * @param {Date} when
 * @param {Date} now
 * @param {number} elapsed
 */
function calendarTime(when, now, elapsed) {
  if (elapsed < 7 * DAY && !isYesterday(when, now)) return weekday.format(when);
  if (elapsed > 364 * DAY) return monthYear.format(when);
  return monthDay.format(when);
}

/**
 * @param {Date} when
 * @param {Date} now
 */
function isYesterday(when, now) {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return yesterday.toDateString() === when.toDateString();
}

/**
 * riverviewer.js's footer time. Unlike the short form, yesterday has its own words.
 *
 * @param {Date} when
 * @param {Date} now
 * @returns {string}
 */
export function longRelativeTime(when, now) {
  const elapsed = now.getTime() - when.getTime();
  if (elapsed < MINUTE) return 'now';
  if (elapsed < HOUR) return plural(Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return plural(Math.floor(elapsed / HOUR), 'hour');
  if (isYesterday(when, now)) return `Yesterday at ${clock.format(when)}`;
  if (elapsed < 7 * DAY) return `${weekdayLong.format(when)} at ${clock.format(when)}`;
  if (elapsed > 364 * DAY) return monthYearLong.format(when);
  return monthDayLong.format(when);
}

/**
 * A feed's pubDate as a river section header shows it, in the reader's own locale.
 *
 * @param {Date | null} pubDate
 * @param {Date} now
 */
export function feedDateText(pubDate, now) {
  if (!pubDate) return '[\u00a0no date\u00a0]';
  const time = pubDate.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const today = pubDate.toDateString() === now.toDateString();
  return `${today ? 'Today' : pubDate.toLocaleDateString()}, ${time}`;
}
