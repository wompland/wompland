import timers from 'node:timers/promises';
import { robotsTxt } from './robots.ts';

const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 10;
/** A run waits at most this long for a site's Crawl-delay; past it the request fails at once. */
const MAX_WAIT_MS = 60_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface PoliteFetchOptions {
  userAgent: string;
  fetch: typeof globalThis.fetch;
}

/**
 * Wraps fetch so TubeWomp crawls like a polite robot: it names itself in
 * `user-agent`, obeys each site's robots.txt and waits out its Crawl-delay.
 * It follows redirects itself so a redirect to another site meets that
 * site's robots.txt too, unless the request asks for `redirect: 'manual'`. It sends only GET requests.
 */
export function politeFetch({ userAgent, fetch }: PoliteFetchOptions): typeof globalThis.fetch {
  const send = identified(userAgent, fetch);
  const robots = robotsTxt(send);
  const waitTurn = crawlPacer();

  async function sendHop(url: URL, request: Request): Promise<Response> {
    if (url.pathname !== '/robots.txt') {
      const { crawlDelayMs } = await robots.permit(url);
      await waitTurn(url.origin, crawlDelayMs, request.signal);
    }
    const response = await send(url, {
      headers: request.headers,
      cache: request.cache,
      redirect: 'manual',
      signal: request.signal,
    });
    return atUrl(response, url.href);
  }

  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== 'GET')
      throw new Error(`TubeWomp sends only GET requests, not ${request.method}`);
    let url = crawlableUrl(request.url);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await sendHop(url, request);
      const location = redirectLocation(response);
      if (location === undefined || request.redirect === 'manual') return response;
      await response.body?.cancel();
      url = crawlableUrl(new URL(location, url).href);
    }
    throw new Error(`${request.url} redirected more than ${MAX_REDIRECTS} times`);
  };
}

/** Adds the user agent and a per-request timeout, which starts only once the request is sent. */
function identified(userAgent: string, fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('user-agent', userAgent);
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetch(input, { ...init, headers, signal });
  };
}

/**
 * Spaces the requests to each origin by its Crawl-delay, across runs. Each
 * request takes its send time before it waits, so concurrent requests to one
 * origin queue up instead of going out together.
 */
function crawlPacer(): (
  origin: string,
  crawlDelayMs: number | undefined,
  signal: AbortSignal,
) => Promise<void> {
  const nextSendAt = new Map<string, number>();
  return async (origin, crawlDelayMs, signal) => {
    if (crawlDelayMs === undefined) return;
    const now = Date.now();
    const sendAt = Math.max(now, nextSendAt.get(origin) ?? now);
    const waitMs = sendAt - now;
    if (waitMs > MAX_WAIT_MS) {
      throw new Error(
        `${origin} asks for ${crawlDelayMs / 1000} s between requests, and TubeWomp's next request there is allowed in ${Math.ceil(waitMs / 1000)} s`,
      );
    }
    nextSendAt.set(origin, sendAt + crawlDelayMs);
    if (waitMs > 0) await timers.setTimeout(waitMs, undefined, { signal });
  };
}

/** Robots rules are per http or https origin, and a fragment is never sent. */
function crawlableUrl(href: string): URL {
  const url = new URL(href);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`TubeWomp fetches only http and https URLs, not ${href}`);
  }
  url.hash = '';
  return url;
}

function redirectLocation(response: Response): string | undefined {
  if (!REDIRECT_STATUSES.has(response.status)) return undefined;
  return response.headers.get('location') ?? undefined;
}

/** Callers resolve relative links against `url`, so it must be where the last hop went. */
function atUrl(response: Response, url: string): Response {
  if (response.url !== url) Object.defineProperty(response, 'url', { value: url });
  return response;
}
