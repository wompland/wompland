import type { Url } from '@wompland/domain';
import {
  decodeBody,
  describeNetworkError,
  readLimited,
  type OutboundFetch,
} from '@wompland/outbound';

/** What an address answered with, whatever the status: an error page can name a feed too. */
export interface LoadedDocument {
  /** Where the document was found, after redirects. */
  url: Url;
  ok: boolean;
  status: number;
  body: string;
}

/** Reads an address, or throws an `UnreachableError` when nothing readable came back. */
export type LoadDocument = (url: Url) => Promise<LoadedDocument>;

export class UnreachableError extends Error {}

/** The site takes no connection from here. Some do that to every server of a hosting company. */
export class RefusedError extends UnreachableError {}

/** A YouTube channel page is over 3 MB. */
const MAX_BYTES = 8 * 1024 * 1024;

/** Some servers answer a bare wildcard with the wrong kind of document, so each kind is named. */
const ACCEPT =
  'text/html, application/rss+xml, application/atom+xml, application/feed+json, text/x-opml, application/xml;q=0.9, application/json;q=0.8, */*;q=0.1';

export interface LoaderOptions {
  outbound: OutboundFetch;
  userAgent: string;
  signal: AbortSignal;
}

export function documentLoader({ outbound, userAgent, signal }: LoaderOptions): LoadDocument {
  return async (url) => {
    try {
      const response = await outbound(url, {
        headers: { accept: ACCEPT, 'user-agent': userAgent },
        signal,
      });
      const bytes = await readLimited(response, MAX_BYTES);
      return {
        url: (response.url || url) as Url,
        ok: response.ok,
        status: response.status,
        body: decodeBody(bytes, response.headers.get('content-type') ?? ''),
      };
    } catch (error) {
      const reason = describeNetworkError(error);
      const Failure = reason === 'ECONNREFUSED' ? RefusedError : UnreachableError;
      throw new Failure(reason, { cause: error });
    }
  };
}
