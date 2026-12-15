import type { Url } from '@wompland/domain';
import { rootCause } from '../errors.ts';
import type { RunContext } from './transformer.ts';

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
      headers: { accept: 'text/html,*/*' },
      signal: context.signal,
    });
  } catch (error) {
    throw new Error(`GET ${url} failed: ${rootCause(error)}`, { cause: error });
  }
}
