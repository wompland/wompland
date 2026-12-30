import type { Url } from '@wompland/domain';
import { rootCause } from '../errors.ts';
import { resolveHttpUrl } from './dom.ts';
import type { RunContext } from './transformer.ts';

const GONE = 410;
const PERMANENT_REDIRECTS = new Set([301, 308]);
const MAX_REDIRECTS = 10;

/** The site says that what was at the address is gone for good. */
export class GoneError extends Error {}

export interface FetchedPage {
  /** Where the page ended up after redirects. */
  url: Url;
  body: string;
}

/** `cache: 'no-store'` keeps the page out of the cache, for a page whose content is not needed again. */
export async function fetchPage(
  url: Url,
  context: RunContext,
  options: Pick<RequestInit, 'cache'> = {},
): Promise<FetchedPage> {
  const response = await request(url, context, options);
  if (!response.ok) {
    const message = `GET ${url} returned ${response.status} ${response.statusText}`;
    throw response.status === GONE ? new GoneError(message) : new Error(message);
  }
  return { url: (response.url || url) as Url, body: await response.text() };
}

/**
 * Where an unbroken run of permanent redirects from `url` leads, on the way to
 * `landedAt`, where a request for it ended up. A temporary redirect ends the run,
 * since the address before it is still the one to keep.
 */
export async function permanentAddress(url: Url, landedAt: Url, context: RunContext): Promise<Url> {
  let address = url;
  for (let hops = 0; address !== landedAt && hops < MAX_REDIRECTS; hops++) {
    const response = await request(address, context, { cache: 'no-store', redirect: 'manual' });
    await response.body?.cancel();
    const isPermanent = PERMANENT_REDIRECTS.has(response.status);
    const next = isPermanent && resolveHttpUrl(response.headers.get('location') ?? '', address);
    if (!next) return address;
    address = next;
  }
  return address;
}

async function request(
  url: Url,
  context: RunContext,
  options: Pick<RequestInit, 'cache' | 'redirect'>,
): Promise<Response> {
  try {
    return await context.fetch(url, {
      ...options,
      headers: { accept: 'text/html,*/*' },
      signal: context.signal,
    });
  } catch (error) {
    throw new Error(`GET ${url} failed: ${rootCause(error)}`, { cause: error });
  }
}
