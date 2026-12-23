import type { RiverFeeds, SyncedPost } from '@wompland/domain';
import type { Destination, Grant } from '@wompland/oidc-client';
import { z } from 'zod';

import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** Nobody waits for these answers, and a page of posts can be 4 MB. */
const TIMEOUT_MS = 30_000;
const POSTS_PER_PAGE = 200;

/** Why RiverWomp did not answer. `no-such-river`: the river is gone, or is not theirs. */
export type RiverProblem = WompProblem | 'no-such-river';

export class RiverError extends Error {
  readonly problem: RiverProblem;

  constructor(problem: RiverProblem, message: string, options?: ErrorOptions) {
    super(message, options);
    this.problem = problem;
  }
}

/** ReaderWomp stores what a river says about its feeds too, and reads it back with this schema. */
export const riverFeedsSchema: z.ZodType<RiverFeeds> = z.object({
  checkedAt: z.string().nullable(),
  error: z.string().nullable(),
  feeds: z.array(
    z.object({
      id: z.int(),
      url: webAddress,
      formerUrls: z.array(webAddress),
      title: z.string(),
      siteUrl: suppliedAddress,
      folders: z.array(z.object({ title: z.string(), includedFrom: webAddress.nullable() })),
      error: z.string().nullable(),
    }),
  ),
});

const date = z.iso.datetime().transform((text) => new Date(text));

const postSchema = z.object({
  id: z.int(),
  feedId: z.int(),
  guid: z.string(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  link: suppliedAddress,
  contentHtml: z.string(),
  enclosure: z
    .object({ url: webAddress, type: z.string().nullable(), length: z.number().nullable() })
    .nullable()
    .catch(null),
  publishedAt: date,
  receivedAt: date,
});

/** A post as RiverWomp offers it, with the dates read. */
export type OfferedPost = Omit<SyncedPost, 'publishedAt' | 'receivedAt' | 'updatedAt'> & {
  publishedAt: Date;
  receivedAt: Date;
};

export interface OfferedPage {
  posts: OfferedPost[];
  removed: number[];
  cursor: string;
  more: boolean;
}

const pageSchema: z.ZodType<OfferedPage> = z.object({
  posts: z.array(postSchema),
  removed: z.array(z.int()),
  cursor: z.string(),
  more: z.boolean(),
});

/** People's rivers in RiverWomp, through its API. */
export class Rivers {
  private readonly riverWomp: Pick<Destination, 'forPerson'>;

  constructor(riverWomp: Pick<Destination, 'forPerson'>) {
    this.riverWomp = riverWomp;
  }

  feeds(grant: Grant, riverId: string): Promise<RiverFeeds> {
    return this.read(grant, `${pathOf(riverId)}/feeds`, async (response) =>
      riverFeedsSchema.parse(await answerOf(response)),
    );
  }

  /** What changed since `cursor`, or everything without one. RiverWomp forgets old cursors. */
  posts(
    grant: Grant,
    riverId: string,
    cursor: string | undefined,
  ): Promise<OfferedPage | 'cursor-too-old'> {
    const query = new URLSearchParams({ limit: String(POSTS_PER_PAGE) });
    if (cursor !== undefined) query.set('after', cursor);
    return this.read(grant, `${pathOf(riverId)}/posts?${query.toString()}`, async (response) => {
      if (response.status === 410 && cursor !== undefined) {
        await response.body?.cancel();
        return 'cursor-too-old';
      }
      const page = pageSchema.parse(await answerOf(response));
      if (page.more && page.cursor === cursor) throw new Error('The next page is this one again');
      return page;
    });
  }

  private async read<Answer>(
    grant: Grant,
    path: string,
    toAnswer: (response: Response) => Promise<Answer>,
  ): Promise<Answer> {
    const send = this.riverWomp.forPerson(grant, 'riverwomp.rivers.read');
    try {
      return await toAnswer(await send(path, { signal: AbortSignal.timeout(TIMEOUT_MS) }));
    } catch (error) {
      if (error instanceof RiverError) throw error;
      throw new RiverError(problemOfFailedCall(error), `Could not ask RiverWomp for ${path}`, {
        cause: error,
      });
    }
  }
}

const pathOf = (riverId: string) => `/api/rivers/${encodeURIComponent(riverId)}`;

const PROBLEM_OF_STATUS: Partial<Record<number, RiverProblem>> = {
  403: 'not-allowed',
  404: 'no-such-river',
};

async function answerOf(response: Response): Promise<unknown> {
  if (response.ok) return response.json();
  await response.body?.cancel();
  throw new RiverError(
    PROBLEM_OF_STATUS[response.status] ?? 'unavailable',
    `RiverWomp answered ${response.status}`,
  );
}
