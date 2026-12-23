import type { PublishedOpmlList, Url } from '@wompland/domain';
import type { FetchWithToken } from '@wompland/oidc-client';
import { z } from 'zod';

/** The person waits for their lists before they see the form, so it must not be long. */
const TIMEOUT_MS = 5_000;

const responseSchema = z.object({
  lists: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      url: z.url({ protocol: /^https?$/ }).transform((url) => url as Url),
      private: z.boolean().exactOptional(),
    }),
  ),
});

/**
 * The OPML lists that a person publishes on another womp, which `fetchFromWomp` calls for
 * them. Throws when the womp does not answer with the lists.
 */
export async function fetchOpmlLists(
  fetchFromWomp: FetchWithToken,
  userAgent: string,
): Promise<PublishedOpmlList[]> {
  const response = await fetchFromWomp('/shared/opml-lists', {
    headers: { accept: 'application/json', 'user-agent': userAgent },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`/shared/opml-lists answered ${response.status}`);
  return responseSchema.parse(await response.json()).lists;
}
