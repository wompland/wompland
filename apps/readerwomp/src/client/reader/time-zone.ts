const COOKIE = 'readerwomp_zone';
const YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Tells the server the person's time zone, so that posts are under the right day. That is needed
 * once in each browser, and after a move to another zone. The page loads again then, before it is
 * first shown.
 */
export function loadInOwnTimeZone(): void {
  const zone = encodeURIComponent(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  if (encodeURIComponent(document.documentElement.dataset.timeZone ?? '') === zone) return;
  const cookie = `${COOKIE}=${zone}`;
  // The server does not know every zone. Asking again would not change that.
  if (document.cookie.split('; ').includes(cookie)) return;
  document.cookie = `${cookie}; path=/; max-age=${YEAR_SECONDS}; samesite=lax`;
  if (document.cookie.split('; ').includes(cookie)) location.reload();
}
