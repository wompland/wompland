import type {
  NewOpmlList,
  NewOpmlListShare,
  OpmlListContents,
  OpmlListFeed,
  OpmlListRefusal,
  OpmlListSummary,
  PersonScope,
  Url,
} from '@wompland/domain';
import type { Destination, Grant } from '@wompland/oidc-client';
import { z } from 'zod';

import { postOf } from './post-of.ts';
import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** A person waits for these answers. Each is a lookup in OpmlWomp's own database. */
const TIMEOUT_MS = 8_000;

/** What ReaderWomp uses of a list. */
export interface ListSummary
  extends Pick<OpmlListSummary, 'id' | 'title' | 'url' | 'feedCount'>, ListAccess {}

/** Who can read a list at its address besides its owner. */
export interface ListAccess extends Pick<OpmlListSummary, 'private'> {
  /** The womps that may read it while it is private. */
  sharedWith: { url: Url }[];
}

/** Whether the womp at the origin `wompUrl` gets no answer when it asks for the list. */
export function isHiddenFrom(wompUrl: string, { private: isPrivate, sharedWith }: ListAccess) {
  return isPrivate && !sharedWith.some(({ url }) => new URL(url).origin === wompUrl);
}

/** What ReaderWomp uses of a list's contents. Included lists are read by RiverWomp. */
export interface ListContents extends Pick<OpmlListContents, 'updatedAt' | 'folders'>, ListAccess {
  feeds: ListFeed[];
}

interface ListFeed extends Pick<OpmlListFeed, 'id' | 'title' | 'feedUrl' | 'folderId'> {
  siteUrl: Url | null;
}

/**
 * Why OpmlWomp did not do what it was asked, besides what can be wrong with any womp:
 * - `no-such-list`: the list is gone, or is not theirs.
 * - `title-taken`, `title-refused`: a new list needs another name.
 * - `cannot-share`: OpmlWomp's settings do not name RiverWomp, so nobody can share a list with it.
 */
export type ListsProblem =
  WompProblem | 'no-such-list' | 'title-taken' | 'title-refused' | 'cannot-share';

export class ListsError extends Error {
  readonly problem: ListsProblem;

  constructor(problem: ListsProblem, message: string, options?: ErrorOptions) {
    super(message, options);
    this.problem = problem;
  }
}

/** Left out in what ReaderWomp stored before it looked at this. */
const access = {
  private: z.boolean().default(false),
  sharedWith: z.array(z.object({ url: webAddress })).default([]),
};
const listSchema: z.ZodType<ListSummary> = z.object({
  ...access,
  id: z.string(),
  title: z.string(),
  url: webAddress,
  feedCount: z.number(),
});
const listsSchema = z.object({ lists: z.array(listSchema) });
/** ReaderWomp stores a list in this form too, and reads it back with this schema. */
export const listContentsSchema: z.ZodType<ListContents> = z.object({
  ...access,
  updatedAt: z.iso.datetime(),
  folders: z.array(z.object({ id: z.string(), title: z.string() })),
  feeds: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      feedUrl: webAddress,
      siteUrl: suppliedAddress,
      folderId: z.string().nullable(),
    }),
  ),
});
const shareSchema = z.object({ url: webAddress });
const refusalSchema = z.object({ error: z.string() });

/** People's lists in OpmlWomp, through its API. apps/opmlwomp/docs/API.md describes it. */
export class OpmlLists {
  private readonly opmlWomp: Pick<Destination, 'forPerson'>;

  constructor(opmlWomp: Pick<Destination, 'forPerson'>) {
    this.opmlWomp = opmlWomp;
  }

  async all(grant: Grant): Promise<ListSummary[]> {
    const { lists } = await this.ask(grant, { path: '/api/lists', answer: listsSchema });
    return lists;
  }

  get(grant: Grant, id: string): Promise<ListSummary> {
    return this.ask(grant, { path: `/api/lists/${encodeURIComponent(id)}`, answer: listSchema });
  }

  contents(grant: Grant, id: string): Promise<ListContents> {
    const path = `/api/lists/${encodeURIComponent(id)}`;
    return this.ask(grant, { path, answer: listContentsSchema });
  }

  /**
   * Makes a private list. Gives the one that has this title already when that is private too, so
   * it can be asked again.
   */
  create(grant: Grant, title: string): Promise<ListSummary> {
    const list: NewOpmlList = { title, private: true };
    return this.ask(grant, {
      path: '/api/lists',
      answer: listSchema,
      change: { scope: 'opmlwomp.lists.write', body: list },
    });
  }

  /** Lets the womp at `wompUrl` read a list, also while it is private. Asking again changes nothing. */
  async share(grant: Grant, id: string, wompUrl: string): Promise<void> {
    const share: NewOpmlListShare = { url: wompUrl };
    await this.ask(grant, {
      path: `/api/lists/${encodeURIComponent(id)}/shares`,
      answer: shareSchema,
      change: { scope: 'opmlwomp.lists.share', body: share },
    });
  }

  private async ask<Answer>(
    grant: Grant,
    { path, answer, change }: Question<Answer>,
  ): Promise<Answer> {
    const send = this.opmlWomp.forPerson(grant, change?.scope ?? 'opmlwomp.lists.read');
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const response = await send(path, { ...(change && postOf(change.body)), signal });
      const body: unknown = await response.json();
      if (response.ok) return answer.parse(body);
      throw new ListsError(
        refusedBecause(response.status, body),
        `OpmlWomp answered ${response.status} to ${path}`,
      );
    } catch (error) {
      if (error instanceof ListsError) throw error;
      throw new ListsError(problemOfFailedCall(error), `Could not ask OpmlWomp for ${path}`, {
        cause: error,
      });
    }
  }
}

interface Question<Answer> {
  path: string;
  answer: z.ZodType<Answer>;
  /** What to send there, and what that takes. Without it, the question only reads. */
  change?: { scope: PersonScope; body: NewOpmlList | NewOpmlListShare };
}

const PROBLEM_OF: Partial<Record<OpmlListRefusal['error'], ListsProblem>> = {
  'no-such-list': 'no-such-list',
  taken: 'title-taken',
  'invalid-request': 'title-refused',
  'unknown-womp': 'cannot-share',
};

function refusedBecause(status: number, body: unknown): ListsProblem {
  if (status === 403) return 'not-allowed';
  const refusal = refusalSchema.safeParse(body).data;
  return PROBLEM_OF[refusal?.error as OpmlListRefusal['error']] ?? 'unavailable';
}
