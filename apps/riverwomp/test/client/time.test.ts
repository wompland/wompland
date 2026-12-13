// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import {
  feedDateText,
  longRelativeTime,
  relativeTime,
  shortRelativeTime,
} from '../../public/client/time.js';

/** Friday, 13 November 2026, noon, in the reader's own zone. */
const NOW = new Date(2026, 10, 13, 12, 0, 0);
const minus = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('a relative time', () => {
  it.each([
    ['in the future', new Date(NOW.getTime() + HOUR), 'now'],
    ['59 seconds ago', minus(59_000), 'now'],
    ['a minute ago', minus(MIN), '1 min'],
    ['five minutes ago', minus(5 * MIN), '5 mins'],
    ['59 minutes ago', minus(59 * MIN + 59_000), '59 mins'],
    ['an hour ago', minus(HOUR), '1 hr'],
    ['23 hours ago, though that was yesterday', minus(23 * HOUR), '23 hrs'],
    ['yesterday, a day or more ago', new Date(2026, 10, 12, 8), 'Nov 12'],
    ['earlier this week', new Date(2026, 10, 10, 12), 'Tue'],
    ['just under a week ago', new Date(2026, 10, 6, 13), 'Fri'],
    ['just over a week ago', new Date(2026, 10, 6, 11), 'Nov 6'],
    ['earlier this year', new Date(2026, 1, 23, 9), 'Feb 23'],
    ['within the last 364 days', new Date(2025, 11, 1), 'Dec 1'],
    ['over a year ago', new Date(2025, 10, 13, 12), 'Nov 2025'],
  ])('%s reads %j', (_, when, expected) => {
    expect(relativeTime(when, NOW)).toBe(expected);
  });

  it('drops the plural s from minutes in a blogroll row, and only there', () => {
    expect(shortRelativeTime(minus(5 * MIN), NOW)).toBe('5 min');
    expect(shortRelativeTime(minus(3 * HOUR), NOW)).toBe('3 hrs');
    expect(relativeTime(minus(5 * MIN), NOW)).toBe('5 mins');
  });
});

describe('a river item’s time', () => {
  it.each([
    ['59 seconds ago', minus(59_000), 'now'],
    ['a minute ago', minus(MIN), '1 minute'],
    ['five minutes ago', minus(5 * MIN), '5 minutes'],
    ['an hour ago', minus(HOUR), '1 hour'],
    ['23 hours ago', minus(23 * HOUR), '23 hours'],
    ['yesterday', new Date(2026, 10, 12, 8, 4), 'Yesterday at 8:04 AM'],
    ['earlier this week', new Date(2026, 10, 10, 15, 30), 'Tuesday at 3:30 PM'],
    ['just over a week ago', new Date(2026, 10, 6, 11), 'November 6'],
    ['over a year ago', new Date(2025, 10, 13, 12), 'November 2025'],
  ])('%s reads %j', (_, when, expected) => {
    expect(longRelativeTime(when, NOW)).toBe(expected);
  });
});

describe('a river section’s feed date', () => {
  it('reads Today for today, a locale date otherwise, and says when there is none', () => {
    expect(feedDateText(new Date(2026, 10, 13, 7, 3), NOW)).toBe('Today, 7:03 AM');
    expect(feedDateText(new Date(2026, 10, 12, 19, 0), NOW)).toBe('11/12/2026, 7:00 PM');
    expect(feedDateText(null, NOW)).toBe('[\u00a0no date\u00a0]');
  });
});
