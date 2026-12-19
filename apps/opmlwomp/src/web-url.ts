import type { Url } from '@wompland/domain';

/** Browsers and servers commonly refuse URLs longer than this. */
export const MAX_URL_LENGTH = 2048;

/** `text` as an http(s) URL without credentials, resolved against `base`, or undefined when it is not one. */
export function webUrl(text: string | undefined, base?: string): Url | undefined {
  if (text === undefined) return undefined;
  const url = URL.parse(text.trim(), base);
  if (url === null || !/^https?:$/.test(url.protocol)) return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.href.length > MAX_URL_LENGTH ? undefined : (url.href as Url);
}
