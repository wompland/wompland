import type { ListUse, PersonScope, Url } from '@wompland/domain';
import type { FetchWithToken } from '@wompland/oidc-client';
import { z } from 'zod';

/** A womp from OpmlWomp's settings that can use people's lists. */
export interface ListUsingWomp {
  name: string;
  /** Its origin. */
  url: Url;
  /** What OpmlWomp asks to do there: see which lists of a person it uses. */
  scope: PersonScope;
}

/** The person waits for the answer before they see their list. */
const TIMEOUT_MS = 2_000;

const webAddress = z.url({ protocol: /^https?$/ }).transform((url) => url as Url);
const answerSchema = z.object({
  uses: z.array(
    z.object({
      title: z.string().exactOptional(),
      url: webAddress,
      list: z.union([z.object({ id: z.string() }), z.object({ url: webAddress })]),
    }),
  ),
});

/** Where a womp, which `fetchFromWomp` calls for a person, uses their lists. Throws when it does not say. */
export async function fetchListUses(
  fetchFromWomp: FetchWithToken,
  userAgent: string,
): Promise<ListUse[]> {
  const response = await fetchFromWomp('/shared/list-uses', {
    headers: { accept: 'application/json', 'user-agent': userAgent },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`/shared/list-uses answered ${response.status}`);
  return answerSchema.parse(await response.json()).uses;
}
