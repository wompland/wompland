export const DEFAULT_RETURN_TO = '/account';

/**
 * Where to send the browser after signing in. Only a path on AuthWomp is
 * allowed, so a crafted link cannot bounce a fresh session to another site.
 */
export function safeReturnTo(value: string | undefined): string {
  if (value === undefined || !value.startsWith('/') || /^\/[/\\]/.test(value)) {
    return DEFAULT_RETURN_TO;
  }
  const url = new URL(value, 'http://authwomp.invalid');
  if (url.origin !== 'http://authwomp.invalid') return DEFAULT_RETURN_TO;
  // Without its dot segments, a path such as /.//evil.example names another site.
  if (url.pathname.startsWith('//')) return DEFAULT_RETURN_TO;
  return url.pathname + url.search;
}
