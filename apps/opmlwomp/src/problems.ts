import type { Url } from '@wompland/domain';
import { readLimited } from '@wompland/outbound';
import { z } from 'zod';

import { webUrl } from './web-url.ts';

/** The person waits for the answer before they see their list. */
const TIMEOUT_MS = 2_000;

/** Holds a problem for every feed of a full list. */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

const since = z.iso
  .datetime()
  .transform((time) => new Date(time))
  .nullable();
const address = { url: z.string(), readAs: z.enum(['feed', 'list']) };

const answerSchema = z.object({
  problems: z.array(
    z.discriminatedUnion('kind', [
      z.object({
        ...address,
        kind: z.literal('failing'),
        error: z.string(),
        failures: z.int().positive(),
        since,
      }),
      z.object({ ...address, kind: z.literal('gone'), since }),
      z.object({
        ...address,
        kind: z.literal('moved'),
        movedTo: z.string().transform((text) => webUrl(text)),
      }),
    ]),
  ),
});

type AnsweredProblem = z.infer<typeof answerSchema>['problems'][number];

/** Something RiverWomp found wrong with an address, which it read as a feed or as a list. */
export type Problem =
  | Exclude<AnsweredProblem, { kind: 'moved' }>
  | (Extract<AnsweredProblem, { kind: 'moved' }> & { movedTo: Url });

/** What RiverWomp knows to be wrong with these addresses. Throws when it does not say. */
export async function fetchProblems(
  riverWompOrigin: string,
  urls: Url[],
  userAgent: string,
): Promise<Problem[]> {
  const endpoint = `${riverWompOrigin}/api/problems`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': userAgent,
    },
    body: JSON.stringify({ urls }),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
  const answer: unknown = JSON.parse(String(await readLimited(response, MAX_ANSWER_BYTES)));
  return answerSchema.parse(answer).problems.filter(isUsable);
}

/** A feed that moved to something other than a web address has nowhere to be updated to. */
function isUsable(problem: AnsweredProblem): problem is Problem {
  return problem.kind !== 'moved' || problem.movedTo !== undefined;
}
