import type { PublishedOpmlList, Url } from '@wompland/domain';
import { z } from 'zod';

/** The person waits for their lists before they see the form, so it must not be long. */
const TIMEOUT_MS = 5_000;

const responseSchema = z.object({
  lists: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      url: z.url({ protocol: /^https?$/ }).transform((url) => url as Url),
    }),
  ),
});

/**
 * The OPML lists a person publishes on TubeWomp, whoever `accessToken` stands for.
 * `tubewompUrl` is the operator's own setting, so this needs no address check.
 * Throws when TubeWomp does not answer with the lists.
 */
export async function fetchOpmlLists(
  tubewompUrl: string,
  accessToken: string,
  userAgent: string,
): Promise<PublishedOpmlList[]> {
  const url = `${tubewompUrl}/shared/opml-lists`;
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
      'user-agent': userAgent,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return responseSchema.parse(await response.json()).lists;
}
