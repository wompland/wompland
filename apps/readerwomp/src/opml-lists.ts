import type {
  NewOpmlList,
  OpmlListContents,
  OpmlListFeed,
  OpmlListRefusal,
  OpmlListSummary,
  Url,
} from '@wompland/domain';
import type { Destination, Grant, WompRequest } from '@wompland/oidc-client';
import { z } from 'zod';

import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** A person waits for these answers. Each is a lookup in OpmlWomp's own database. */
const TIMEOUT_MS = 8_000;

/** What ReaderWomp uses of a list. */
export type ListSummary = Pick<OpmlListSummary, 'id' | 'title' | 'url' | 'feedCount'>;

/** What ReaderWomp uses of a list's contents. Included lists are read by RiverWomp. */
export interface ListContents extends Pick<OpmlListContents, 'updatedAt' | 'folders'> {
  feeds: ListFeed[];
}

interface ListFeed extends Pick<OpmlListFeed, 'id' | 'title' | 'feedUrl' | 'folderId'> {
  siteUrl: Url | null;
}

/**
 * Why OpmlWomp did not do what it was asked, besides what can be wrong with any womp:
 * - `no-such-list`: the list is gone, or is not theirs.
 * - `title-taken`, `title-refused`: a new list needs another name.
 */
export type ListsProblem = WompProblem | 'no-such-list' | 'title-taken' | 'title-refused';

export class ListsError extends Error {
  readonly problem: ListsProblem;

  constructor(problem: ListsProblem, message: string, options?: ErrorOptions) {
    super(message, options);
    this.problem = problem;
  }
}

const listSchema: z.ZodType<ListSummary> = z.object({
  id: z.string(),
  title: z.string(),
  url: webAddress,
  feedCount: z.number(),
});
const listsSchema = z.object({ lists: z.array(listSchema) });
/** ReaderWomp stores a list in this form too, and reads it back with this schema. */
export const listContentsSchema: z.ZodType<ListContents> = z.object({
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

  /** Gives the list that has this title already when there is one, so it can be asked again. */
  create(grant: Grant, title: string): Promise<ListSummary> {
    const list: NewOpmlList = { title };
    return this.ask(grant, { path: '/api/lists', answer: listSchema, creates: list });
  }

  private async ask<Answer>(
    grant: Grant,
    { path, answer, creates }: Question<Answer>,
  ): Promise<Answer> {
    const send = this.opmlWomp.forPerson(
      grant,
      creates === undefined ? 'opmlwomp.lists.read' : 'opmlwomp.lists.write',
    );
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const response = await send(path, { ...postOf(creates), signal });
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
  /** What to create there. Without it, the question only reads. */
  creates?: NewOpmlList;
}

function postOf(creates: NewOpmlList | undefined): WompRequest {
  if (creates === undefined) return {};
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(creates),
  };
}

const PROBLEM_OF: Partial<Record<OpmlListRefusal['error'], ListsProblem>> = {
  'no-such-list': 'no-such-list',
  taken: 'title-taken',
  'invalid-request': 'title-refused',
};

function refusedBecause(status: number, body: unknown): ListsProblem {
  if (status === 403) return 'not-allowed';
  const refusal = refusalSchema.safeParse(body).data;
  return PROBLEM_OF[refusal?.error as OpmlListRefusal['error']] ?? 'unavailable';
}
