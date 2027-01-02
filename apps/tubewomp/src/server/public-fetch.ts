import type { OutboundFetch } from '@wompland/outbound';
import { outboundFetchFor, ResponseTooLarge } from '@wompland/outbound';

/** As much as the other womps read of a page. A YouTube page is over 3 MB. */
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

/**
 * A fetch that reaches only the public internet, for URLs that people supply.
 * Reading a body past `MAX_PAGE_BYTES` fails.
 */
export function publicFetch(
  outbound: OutboundFetch = outboundFetchFor({ allowPrivateNetworks: false }),
): typeof globalThis.fetch {
  return async (input, init) => {
    const { url, method, headers, redirect, signal } = new Request(input, init);
    return limited(await outbound(url, { method, headers, redirect, signal }));
  };
}

/** The same response, whose body fails when it turns out too long, before all of it is in memory. */
function limited(response: Response): Response {
  if (response.body === null) return response;
  const { status, statusText, headers, url } = response;
  const body = response.body.pipeThrough(byteLimit());
  const copy = new Response(body, { status, statusText, headers });
  // Callers resolve relative links against it. Configurable, so politeFetch can set it to the hop it sent.
  return Object.defineProperty(copy, 'url', { value: url, configurable: true });
}

function byteLimit(): TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>> {
  let size = 0;
  return new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > MAX_PAGE_BYTES) throw new ResponseTooLarge(MAX_PAGE_BYTES);
      controller.enqueue(chunk);
    },
  });
}
