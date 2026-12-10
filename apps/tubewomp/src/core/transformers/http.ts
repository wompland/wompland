import type { Url } from '@wompland/domain';
import { errorMessage } from '../errors.ts';
import type { RunContext } from './transformer.ts';

const TIMEOUT_MS = 15_000;

export interface FetchedPage {
  /** Where the page ended up after redirects. */
  url: Url;
  body: string;
}

export async function fetchPage(url: Url, context: RunContext): Promise<FetchedPage> {
  const response = await request(url, context);
  if (!response.ok) {
    throw new Error(`GET ${url} returned ${response.status} ${response.statusText}`);
  }
  return { url: (response.url || url) as Url, body: await response.text() };
}

async function request(url: Url, context: RunContext): Promise<Response> {
  try {
    return await context.fetch(url, {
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
