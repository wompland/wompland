import { describeNetworkError, type OutboundFetch } from './net/outbound.ts';
import { withoutNullish } from './records.ts';
import type { FetchResult } from './types.ts';

/**
 * Servers that negotiate content (outpost, for one) answer a bare wildcard and even
 * `application/xml` with HTML, so each kind of document names its own type first.
 */
export const ACCEPT = {
  opml: 'text/x-opml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1',
  feed: 'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.8, application/json;q=0.7, */*;q=0.1',
} as const;

export interface FetchRequest {
  url: string;
  accept: string;
  etag?: string | null;
  lastModified?: string | null;
}

export interface FetchLimits {
  /** Refuses private addresses unless the operator allowed them. */
  outbound: OutboundFetch;
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
}

type FetchError = Extract<FetchResult, { kind: 'error' }>;
type Rejection = Extract<FetchResult, { kind: 'error' | 'gone' }>;

export async function fetchDocument(
  request: FetchRequest,
  limits: FetchLimits,
): Promise<FetchResult> {
  const response = await send(request, limits);
  if ('kind' in response) return response;
  if (response.status === 304) return { kind: 'not-modified' };
  const rejection = rejectionFor(response);
  if (rejection) {
    await response.body?.cancel();
    return rejection;
  }
  const document = await readDocument(response, request.url, limits.maxBytes);
  if (document.kind === 'ok' && isHtmlDocument(document.body)) {
    const wanted = request.accept.split(',')[0];
    return {
      kind: 'error',
      message: `Got an HTML page, not the document requested (Accept: ${wanted})`,
    };
  }
  return document;
}

async function send(request: FetchRequest, limits: FetchLimits): Promise<Response | FetchError> {
  try {
    return await limits.outbound(request.url, {
      headers: requestHeaders(request, limits.userAgent),
      redirect: 'follow',
      signal: AbortSignal.timeout(limits.timeoutMs),
    });
  } catch (err) {
    return { kind: 'error', message: describeNetworkError(err) };
  }
}

function requestHeaders(request: FetchRequest, userAgent: string): Record<string, string> {
  const headers: Record<string, string> = {
    accept: request.accept,
    'user-agent': userAgent,
  };
  if (request.etag) headers['if-none-match'] = request.etag;
  if (request.lastModified) headers['if-modified-since'] = request.lastModified;
  return headers;
}

function rejectionFor(response: Response): Rejection | undefined {
  if (response.ok) return undefined;
  if (response.status === 410) return { kind: 'gone' };
  const rejection: FetchError = {
    kind: 'error',
    message: `HTTP ${response.status}`,
    status: response.status,
  };
  const retryAfterMs = THROTTLING.has(response.status) ? retryAfter(response.headers) : undefined;
  return retryAfterMs === undefined ? rejection : { ...rejection, retryAfterMs };
}

const THROTTLING = new Set([429, 503]);

/**
 * `Retry-After` is either seconds or an HTTP date. A date is measured against the
 * response's own `Date`, so a skewed local clock doesn't stretch or shrink the wait.
 */
function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after')?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const until = Date.parse(value);
  if (Number.isNaN(until)) return undefined;
  const sent = Date.parse(headers.get('date') ?? '');
  return Math.max(0, until - (Number.isNaN(sent) ? Date.now() : sent));
}

const SNIFF_CHARS = 4096;
const MAX_LEADING_COMMENTS = 64;
const HTML_OPENING = /^<(?:!doctype\s+html|html)[\s>]/i;

/**
 * Judged by the body, not the content type: some servers label real feeds text/html,
 * and a negotiating server that ignores Accept sends an HTML page. The body is
 * untrusted, so the scan is linear over a bounded prefix and never backtracks.
 */
function isHtmlDocument(body: string): boolean {
  const head = body.slice(0, SNIFF_CHARS);
  let at = skipWhitespace(head, 0);
  for (let seen = 0; seen < MAX_LEADING_COMMENTS && head.startsWith('<!--', at); seen++) {
    const end = head.indexOf('-->', at + 4);
    if (end === -1) return false;
    at = skipWhitespace(head, end + 3);
  }
  return HTML_OPENING.test(head.slice(at, at + 32));
}

function skipWhitespace(text: string, from: number): number {
  let at = from;
  while (at < text.length && /\s/.test(text.charAt(at))) at++;
  return at;
}

async function readDocument(
  response: Response,
  url: string,
  maxBytes: number,
): Promise<FetchResult> {
  const contentType = response.headers.get('content-type') ?? '';
  let body: string;
  try {
    body = decode(await readLimited(response, maxBytes), contentType);
  } catch (err) {
    return { kind: 'error', message: (err as Error).message };
  }
  return {
    kind: 'ok',
    body,
    contentType,
    finalUrl: response.url || url,
    ...cacheHeaders(response),
  };
}

function cacheHeaders(response: Response): {
  etag?: string;
  lastModified?: string;
  linkHeader?: string;
} {
  return withoutNullish({
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    linkHeader: response.headers.get('link'),
  });
}

/** A body that passed the most bytes its reader would take. */
export class ResponseTooLarge extends Error {
  constructor(maxBytes: number) {
    super(`Response larger than ${maxBytes} bytes`);
  }
}

/** The body, read until it passes `maxBytes`, which throws and cancels the rest. */
export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new ResponseTooLarge(maxBytes);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The charset comes from the header, then the XML declaration, then UTF-8. */
function decode(bytes: Buffer, contentType: string): string {
  const prolog = bytes.subarray(0, 200).toString('latin1');
  const declared =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(prolog)?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
