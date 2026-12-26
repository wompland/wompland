import type { NewRiver, RiverFeeds, SyncedPost, Url } from '@wompland/domain';
import type { Destination, Grant, WompRequest } from '@wompland/oidc-client';
import { z } from 'zod';

import { withBody } from './with-body.ts';
import type { LinkedRiver } from './setup.ts';
import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** Nobody waits for these answers, and a page of posts can be 4 MB. */
const TIMEOUT_MS = 30_000;
const POSTS_PER_PAGE = 200;
/** Someone may be waiting for an icon, and many can be asked for at once. */
const ICON_TIMEOUT_MS = 5_000;
const MAX_ICON_BYTES = 1024 * 1024;

/** Someone waits for these. RiverWomp takes up to 5 seconds to read the list of a new river. */
const FOLLOW_TIMEOUT_MS = 15_000;
const REMOVE_TIMEOUT_MS = 8_000;

/**
 * Why RiverWomp did not do what it was asked, besides what can be wrong with any womp:
 * - `no-such-river`: the river is gone, or is not theirs.
 * - `outdated`: this RiverWomp does not have that part of the API yet. The river can be there.
 */
export type RiverProblem = WompProblem | 'no-such-river' | 'outdated';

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

/** A river that follows a list. */
export interface FollowedRiver extends LinkedRiver {
  /** Why RiverWomp could not read the list just now, as it puts it. */
  listError: string | undefined;
}

const followedRiver: z.ZodType<FollowedRiver> = z
  .object({
    id: z.string(),
    removable: z.boolean(),
    list: z.object({ message: z.string().optional() }),
  })
  .transform(({ id, removable, list }) => ({ id, isOurs: removable, listError: list.message }));

const refusalSchema = z.object({ error: z.string() });

/** `unknown`: RiverWomp has not looked for it yet, or does not have the feed. */
export type FeedIcon =
  { kind: 'image'; type: string; bytes: Uint8Array<ArrayBuffer> } | { kind: 'none' | 'unknown' };

/** People's rivers in RiverWomp, through its API. */
export class Rivers {
  private readonly riverWomp: Pick<Destination, 'forPerson'>;

  constructor(riverWomp: Pick<Destination, 'forPerson'>) {
    this.riverWomp = riverWomp;
  }

  /**
   * Has a private river follow the list at `listUrl`, or gives the river the person has for it. For
   * that one, RiverWomp reads the list again unless it could the last time.
   */
  follow(grant: Grant, listUrl: string): Promise<FollowedRiver> {
    const river: NewRiver = { listUrl };
    return this.ask(grant, {
      path: '/api/rivers',
      change: withBody('POST', river),
      timeoutMs: FOLLOW_TIMEOUT_MS,
      toAnswer: async (response) => followedRiver.parse(await answerOf(response)),
    });
  }

  /** Removes a river that ReaderWomp made. One that is not, or not any more, stays without a word. */
  remove(grant: Grant, riverId: string): Promise<void> {
    return this.ask(grant, {
      path: pathOf(riverId),
      change: { method: 'DELETE' },
      timeoutMs: REMOVE_TIMEOUT_MS,
      toAnswer: async (response) => {
        if (response.ok || response.status === 409) await response.body?.cancel();
        else await answerOf(response);
      },
    });
  }

  /** Has RiverWomp read the river's list and a feed that it just got, and ends when its posts are there. */
  refresh(grant: Grant, riverId: string, feedUrl: string): Promise<void> {
    return this.ask(grant, {
      path: `${pathOf(riverId)}/refresh`,
      change: withBody('POST', { feedUrl }),
      toAnswer: async (response) => {
        if (response.ok) await response.body?.cancel();
        else await answerOf(response);
      },
    });
  }

  feeds(grant: Grant, riverId: string): Promise<RiverFeeds> {
    return this.ask(grant, {
      path: `${pathOf(riverId)}/feeds`,
      toAnswer: async (response) => riverFeedsSchema.parse(await answerOf(response)),
    });
  }

  /** What changed since `cursor`, or everything without one. RiverWomp forgets old cursors. */
  posts(
    grant: Grant,
    riverId: string,
    cursor: string | undefined,
  ): Promise<OfferedPage | 'cursor-too-old'> {
    const query = new URLSearchParams({ limit: String(POSTS_PER_PAGE) });
    if (cursor !== undefined) query.set('after', cursor);
    return this.ask(grant, {
      path: `${pathOf(riverId)}/posts?${query.toString()}`,
      toAnswer: async (response) => {
        if (response.status === 410 && cursor !== undefined) {
          await response.body?.cancel();
          return 'cursor-too-old';
        }
        const page = pageSchema.parse(await answerOf(response));
        if (page.more && page.cursor === cursor) throw new Error('The next page is this one again');
        return page;
      },
    });
  }

  /** The icon of a feed's site. */
  icon(grant: Grant, feedUrl: Url): Promise<FeedIcon> {
    const query = new URLSearchParams({ url: feedUrl });
    return this.ask(grant, {
      path: `/api/icon?${query.toString()}`,
      toAnswer: iconOf,
      timeoutMs: ICON_TIMEOUT_MS,
    });
  }

  private async ask<Answer>(
    grant: Grant,
    { path, toAnswer, timeoutMs = TIMEOUT_MS, change }: Question<Answer>,
  ): Promise<Answer> {
    const scope = change === undefined ? 'riverwomp.rivers.read' : 'riverwomp.rivers.write';
    const send = this.riverWomp.forPerson(grant, scope);
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      return await toAnswer(await send(path, { ...change, signal }));
    } catch (error) {
      if (error instanceof RiverError) throw error;
      throw new RiverError(problemOfFailedCall(error), `Could not ask RiverWomp for ${path}`, {
        cause: error,
      });
    }
  }
}

interface Question<Answer> {
  path: string;
  toAnswer: (response: Response) => Promise<Answer>;
  timeoutMs?: number;
  /** What to change there. Without it, the question only reads. */
  change?: WompRequest;
}

const pathOf = (riverId: string) => `/api/rivers/${encodeURIComponent(riverId)}`;

async function answerOf(response: Response): Promise<unknown> {
  if (response.ok) return response.json();
  throw new RiverError(await refusedBecause(response), `RiverWomp answered ${response.status}`);
}

async function refusedBecause(response: Response): Promise<RiverProblem> {
  const body: unknown = await response.json().catch(() => undefined);
  if (response.status === 403) return 'not-allowed';
  if (response.status === 404) {
    return refusalSchema.safeParse(body).data?.error === 'no-such-river'
      ? 'no-such-river'
      : 'outdated';
  }
  // RiverWomp's API says so when it refuses a token. Its pages, which answer where it has no API, do not.
  const isPage = response.status === 401 && !response.headers.has('www-authenticate');
  return isPage ? 'outdated' : 'unavailable';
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
