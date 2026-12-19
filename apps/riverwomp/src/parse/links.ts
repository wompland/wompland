import { MAX_URL_LENGTH } from './limits.ts';
import { attr } from './xml.ts';

export interface PushLinks {
  hub?: string;
  self?: string;
}

const HTTP_PROTOCOLS = ['http:', 'https:'];
/**
 * A DNS name (an IDN arrives as punycode), an IPv4 address or a bracketed IPv6
 * address. URL parsing accepts `"`, `'`, `=`, `(`, `{`, `&` and `;` in a host and
 * serializes them as written, so any other host could carry markup.
 */
const PLAIN_HOST = /^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/i;
const BREAKS_OUT_OF_ATTRIBUTE = /["'<>`\s]/;

/**
 * Resolves `url` against `base` and keeps it only when it is http(s) on a plain
 * host. Clients concatenate these URLs into HTML attributes, so the result never
 * holds a quote, angle bracket, backtick or whitespace: URL serialization
 * percent-encodes most of them, and the apostrophe and backtick it leaves in a
 * path, query or fragment are encoded here. A result past MAX_URL_LENGTH is no URL.
 */
export function httpUrl(url: string | undefined, base: string | undefined): string | undefined {
  if (url === undefined || !URL.canParse(url, base)) return undefined;
  const parsed = new URL(url, base);
  if (!HTTP_PROTOCOLS.includes(parsed.protocol) || !PLAIN_HOST.test(parsed.hostname))
    return undefined;
  const href = parsed.href.replace(/'/g, '%27').replace(/`/g, '%60');
  if (href.length > MAX_URL_LENGTH) return undefined;
  return BREAKS_OUT_OF_ATTRIBUTE.test(href) ? undefined : href;
}

/**
 * A WebSub hub or self URL. An absolute one is kept exactly as written, because
 * the hub matches the topic byte for byte. Never served to clients.
 */
export function pushUrl(url: string | undefined, base: string | undefined): string | undefined {
  const href = httpUrl(url, base);
  if (href === undefined || String(url).length > MAX_URL_LENGTH) return href;
  return URL.canParse(String(url)) ? url : href;
}

/**
 * Clients match on `xmlUrl` and paste it into `data-feedUrl="..."`, so it is never
 * rewritten: an outline whose `xmlUrl` isn't an http(s) URL free of quotes,
 * brackets, backticks and whitespace, within MAX_URL_LENGTH, is dropped instead.
 */
const SERVABLE_FEED_URL = /^https?:\/\/[^"'<>`\s]+$/i;

export function isServableFeedUrl(xmlUrl: string | undefined): xmlUrl is string {
  if (xmlUrl === undefined || xmlUrl.length > MAX_URL_LENGTH) return false;
  return SERVABLE_FEED_URL.test(xmlUrl) && URL.canParse(xmlUrl);
}

function hasRel(link: unknown, rel: string): boolean {
  const rels = (attr(link, 'rel') ?? 'alternate').toLowerCase().split(/\s+/);
  return rels.includes(rel);
}

/** The `href` of the first `<link>` with the given `rel` (a missing rel means alternate). */
export function findRel(links: unknown[], rel: string): string | undefined {
  const link = links.find((candidate) => hasRel(candidate, rel));
  return attr(link, 'href');
}

export function pushLinks(links: unknown[]): PushLinks {
  return { hub: findRel(links, 'hub'), self: findRel(links, 'self') };
}

/** Hub and self from an HTTP Link header: `<url>; rel="hub", <url>; rel="self"`. */
export function parseLinkHeader(header: string | undefined): PushLinks {
  const entries = [...(header ?? '').matchAll(/<([^>]*)>([^,]*)/g)].map(([, url, params]) => ({
    url: String(url),
    rels: headerRels(String(params)),
  }));
  const withRel = (rel: string) => entries.find((entry) => entry.rels.includes(rel))?.url;
  return { hub: withRel('hub'), self: withRel('self') };
}

function headerRels(params: string): string[] {
  const rels = /rel\s*=\s*"?([^";]+)"?/i.exec(params)?.[1] ?? '';
  return rels.toLowerCase().split(/\s+/);
}
