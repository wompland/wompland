import {
  decodeBody,
  describeNetworkError,
  readLimited,
  type OutboundFetch,
} from '@wompland/outbound';

import manifest from '../../package.json' with { type: 'json' };
import { SECOND_MS } from '../time.ts';
import { feedItems, NotAFeedError, type FeedItem } from './feed-items.ts';

/** These two are RiverWomp's, so that both can read the same feeds. */
const TIMEOUT_MS = 20 * SECOND_MS;
const MAX_BYTES = 4 * 1024 * 1024;

const HEADERS = {
  accept:
    'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.8, application/json;q=0.7, */*;q=0.1',
  'user-agent': `ReaderWomp/${manifest.version} (+https://reader.wompland.com)`,
};

export interface OriginalFeed {
  items: FeedItem[];
  /** The host that answered, after redirects. */
  host: string;
}

/** The original feed could not be read now. The message can name its address, which can hold a key. */
export class UnreadableFeedError extends Error {}

export async function readOriginalFeed(url: string, fetch: OutboundFetch): Promise<OriginalFeed> {
  try {
    const response = await fetch(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new UnreadableFeedError(`HTTP ${response.status}`);
    }
    const contentType = response.headers.get('content-type') ?? '';
    const body = decodeBody(await readLimited(response, MAX_BYTES), contentType);
    return { items: feedItems(body, response.url), host: new URL(response.url).host };
  } catch (error) {
    if (error instanceof UnreadableFeedError) throw error;
    const message = error instanceof NotAFeedError ? error.message : describeNetworkError(error);
    throw new UnreadableFeedError(message, { cause: error });
  }
}
