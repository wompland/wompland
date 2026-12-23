import type { RiverFeeds, SyncedPost, Url } from '@wompland/domain';
import type { Destination, Grant } from '@wompland/oidc-client';
import { z } from 'zod';

import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** Nobody waits for these answers, and a page of posts can be 4 MB. */
const TIMEOUT_MS = 30_000;
const POSTS_PER_PAGE = 200;
/** Someone may be waiting for an icon, and many can be asked for at once. */
const ICON_TIMEOUT_MS = 5_000;
const MAX_ICON_BYTES = 1024 * 1024;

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

/** `unknown`: RiverWomp has not looked for it yet, or does not have the feed. */
export type FeedIcon =
  { kind: 'image'; type: string; bytes: Uint8Array<ArrayBuffer> } | { kind: 'none' | 'unknown' };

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

  /** The icon of a feed's site. */
  icon(grant: Grant, feedUrl: Url): Promise<FeedIcon> {
    const query = new URLSearchParams({ url: feedUrl });
    return this.read(grant, `/api/icon?${query.toString()}`, iconOf, ICON_TIMEOUT_MS);
  }

  private async read<Answer>(
    grant: Grant,
    path: string,
    toAnswer: (response: Response) => Promise<Answer>,
    timeoutMs = TIMEOUT_MS,
  ): Promise<Answer> {
    const send = this.riverWomp.forPerson(grant, 'riverwomp.rivers.read');
    try {
      return await toAnswer(await send(path, { signal: AbortSignal.timeout(timeoutMs) }));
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

async function iconOf(response: Response): Promise<FeedIcon> {
  const type = response.headers.get('content-type') ?? '';
  if (response.status === 200 && type.startsWith('image/')) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength <= MAX_ICON_BYTES ? { kind: 'image', type, bytes } : { kind: 'none' };
  }
  await response.body?.cancel();
  if (response.status === 204) return { kind: 'none' };
  if (response.status === 202 || response.status === 404) return { kind: 'unknown' };
  throw new RiverError('unavailable', `RiverWomp answered ${response.status} to an icon`);
}
