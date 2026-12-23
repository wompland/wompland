import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';

import { isTimeZone } from '../ui/calendar.ts';

/** src/client/reader/time-zone.ts sets it. */
const TIME_ZONE_COOKIE = 'readerwomp_zone';

export function timeZoneOf(c: Context): string {
  const name = getCookie(c, TIME_ZONE_COOKIE) ?? '';
  return isTimeZone(name) ? name : 'UTC';
}
