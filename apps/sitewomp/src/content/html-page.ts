import { decodeBody, readLimited, type OutboundFetch } from '@wompland/outbound';

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const GONE = [404, 410];

export type HtmlPage =
  | {
      isThere: true;
      /** Where it was in the end. */
      address: string;
      /** Empty for a page of another type. */
      html: string;
    }
  | { isThere: false };

/** Gets a page of someone else. Throws when it cannot be read now. */
export async function readHtml(fetch: OutboundFetch, address: string): Promise<HtmlPage> {
  const headers = { accept: 'text/html', 'user-agent': 'SiteWomp' };
  const response = await fetch(address, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (GONE.includes(response.status)) return { isThere: false };
  if (!response.ok) throw new Error(`It answered ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  const bytes = await readLimited(response, MAX_BYTES);
  const html = type.includes('html') ? decodeBody(bytes, type) : '';
  return { isThere: true, address: response.url || address, html };
}
