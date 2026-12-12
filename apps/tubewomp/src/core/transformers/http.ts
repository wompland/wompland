import type { Url } from '@wompland/domain';
import { errorMessage } from '../errors.ts';
import type { RunContext } from './transformer.ts';

const TIMEOUT_MS = 15_000;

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
    throw new Error(`GET ${url} returned ${response.status} ${response.statusText}`);
  }
  return { url: (response.url || url) as Url, body: await response.text() };
}

async function request(
  url: Url,
  context: RunContext,
  options: Pick<RequestInit, 'cache'>,
): Promise<Response> {
  try {
    return await context.fetch(url, {
      ...options,
      headers: { 'user-agent': 'TubeWomp/0.1 (+https://wompland.com)', accept: 'text/html,*/*' },
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch (error) {
    throw new Error(`GET ${url} failed: ${rootCause(error)}`, { cause: error });
  }
}

/** undici reports "fetch failed" and keeps the reason, such as ENOTFOUND, in `cause`. */
function rootCause(error: unknown): string {
  if (error instanceof Error && error.cause !== undefined) return rootCause(error.cause);
  return errorMessage(error);
}
