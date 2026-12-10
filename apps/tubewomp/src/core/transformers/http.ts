import type { Url } from '@wompland/domain';
import type { RunContext } from './transformer.ts';

const TIMEOUT_MS = 15_000;

export interface FetchedPage {
  /** Where the page ended up after redirects. */
  url: Url;
  body: string;
}

export async function fetchPage(url: Url, context: RunContext): Promise<FetchedPage> {
  const response = await context.fetch(url, {
    headers: { 'user-agent': 'TubeWomp/0.1 (+https://wompland.com)', accept: 'text/html,*/*' },
    signal: AbortSignal.any([context.signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (!response.ok) {
    throw new Error(`GET ${url} returned ${response.status} ${response.statusText}`);
  }
  return { url: (response.url || url) as Url, body: await response.text() };
}
