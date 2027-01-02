import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import type { ManageContext } from './manage-request.ts';

const COOKIE = 'pinwomp_notice';

const NOTICES = {
  saved: 'Your pin is saved.',
  read: 'The pin is marked as read.',
  deleted: 'The pin is deleted.',
  merged: 'The tags are replaced.',
};
export type Notice = keyof typeof NOTICES;

/**
 * Has the next list say what was done. This goes in a cookie and not in the address, which would
 * say it again when someone reloads or bookmarks the list.
 */
export function leaveNotice(c: ManageContext, notice: Notice): void {
  setCookie(c, COOKIE, notice, { httpOnly: true, sameSite: 'Lax', maxAge: 60 });
}

/** What the last request left to say, which is then said only once. */
export function takeNotice(c: ManageContext): string | undefined {
  const notice = getCookie(c, COOKIE);
  if (notice === undefined) return undefined;
  deleteCookie(c, COOKIE);
  return Object.hasOwn(NOTICES, notice) ? NOTICES[notice as Notice] : undefined;
}
