import type { Url } from '@wompland/domain';
import { z } from 'zod';
import { formats } from '../core/formats/index.ts';
import { parseOpml } from '../core/formats/opml.ts';
import type { Store } from './store.ts';

/** Keeps each question well below the 6,000 addresses and 2 MB that RiverWomp takes at once. */
const FEEDS_PER_QUESTION = 1_000;
const TIMEOUT_MS = 30_000;

const answerSchema = z.object({
  problems: z.array(
    z.object({
      url: z.string().transform((url) => url as Url),
      readAs: z.enum(['feed', 'list']),
      kind: z.enum(['failing', 'gone', 'moved']),
    }),
  ),
});

export interface RiverWomp {
  origin: string;
  userAgent: string;
}

/**
 * Asks RiverWomp, which reads feeds all day, which feeds in the published lists
 * are broken, so the next run looks for those sites' feeds again. It asks only
 * about published lists, because anyone can read those already.
 */
export async function checkPublishedFeeds(store: Store, riverWomp: RiverWomp): Promise<void> {
  const feedUrls = publishedFeedUrls(store);
  for (let start = 0; start < feedUrls.length; start += FEEDS_PER_QUESTION) {
    const asked = feedUrls.slice(start, start + FEEDS_PER_QUESTION);
    store.reportBrokenFeeds(await fetchBrokenFeeds(asked, riverWomp));
  }
}

function publishedFeedUrls(store: Store): Url[] {
  const lists = store.listPublishedBodies(formats.opml.contentType).map(parseOpml);
  const feedUrls = lists.flatMap((list) => list.subscriptions.map(({ feedUrl }) => feedUrl));
  return [...new Set(feedUrls)];
}

/** Leaves out feeds that only moved, since Discover feed follows those itself. */
async function fetchBrokenFeeds(feedUrls: Url[], riverWomp: RiverWomp): Promise<Url[]> {
  const endpoint = `${riverWomp.origin}/api/problems`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': riverWomp.userAgent,
    },
    body: JSON.stringify({ urls: feedUrls }),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
  return answerSchema
    .parse(await response.json())
    .problems.filter(({ readAs, kind }) => readAs === 'feed' && kind !== 'moved')
    .map(({ url }) => url);
}
