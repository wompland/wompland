/**
 * Where to go after signing in: a path on this womp, never another origin.
 * Anything else, such as `//evil.example` or `https://evil.example`, becomes `/`.
 */
export function safeReturnTo(value: string | undefined): string {
  if (value === undefined || !value.startsWith('/')) return '/';
  const url = new URL(value, 'http://womp.invalid');
  // Resolving dot segments can leave a path such as `//evil.example`, which a browser reads as another host.
  if (url.origin !== 'http://womp.invalid' || url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}
