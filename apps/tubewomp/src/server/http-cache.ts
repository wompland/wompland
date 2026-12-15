/** A page body kept with the validators that let us ask whether it changed. */
export interface CachedResponse {
  /** The URL that was requested. */
  url: string;
  /** Where the request ended up after redirects. */
  finalUrl: string;
  etag?: string;
  lastModified?: string;
  contentType?: string;
  body: string;
  storedAt: string;
}

export interface HttpCache {
  /** The page kept for `url`, if there is one, which counts as using it. */
  reuseCachedResponse(url: string): CachedResponse | undefined;
  cacheResponse(cached: CachedResponse): void;
}

/**
 * Wraps fetch so a GET for a page we have seen asks the server whether it
 * changed. A 304 answer comes back as a 200 carrying the cached body, so
 * callers cannot tell the difference except that the page was not downloaded.
 * A `no-store` request goes around the cache.
 */
export function cachingFetch(
  cache: HttpCache,
  fetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== 'GET') return fetch(request);
    // Sent as an ordinary request: fetch would tell servers not to use their caches either.
    if (request.cache === 'no-store') return fetch(new Request(request, { cache: 'default' }));
    const cached = cache.reuseCachedResponse(request.url);
    const response = await fetch(withValidators(request, cached));
    if (response.status === 304 && cached !== undefined) return cachedBody(cached);
    if (response.status === 200) await remember(cache, request.url, response);
    return response;
  };
}

function withValidators(request: Request, cached: CachedResponse | undefined): Request {
  if (cached === undefined) return request;
  const headers = new Headers(request.headers);
  if (cached.etag !== undefined) headers.set('if-none-match', cached.etag);
  if (cached.lastModified !== undefined) headers.set('if-modified-since', cached.lastModified);
  return new Request(request, { headers });
}

function cachedBody(cached: CachedResponse): Response {
  const headers = new Headers();
  if (cached.contentType !== undefined) headers.set('content-type', cached.contentType);
  const response = new Response(cached.body, { status: 200, headers });
  // Callers resolve relative links against where the page ended up. Configurable, so politeFetch can set it to the hop it sent.
  Object.defineProperty(response, 'url', { value: cached.finalUrl, configurable: true });
  return response;
}

/** Only a response with a validator is worth keeping: without one we cannot revalidate it. */
async function remember(cache: HttpCache, url: string, response: Response): Promise<void> {
  const etag = response.headers.get('etag') ?? undefined;
  const lastModified = response.headers.get('last-modified') ?? undefined;
  if (etag === undefined && lastModified === undefined) return;
  const cached: CachedResponse = {
    url,
    finalUrl: response.url || url,
    body: await response.clone().text(),
    storedAt: new Date().toISOString(),
  };
  if (etag !== undefined) cached.etag = etag;
  if (lastModified !== undefined) cached.lastModified = lastModified;
  const contentType = response.headers.get('content-type') ?? undefined;
  if (contentType !== undefined) cached.contentType = contentType;
  cache.cacheResponse(cached);
}
