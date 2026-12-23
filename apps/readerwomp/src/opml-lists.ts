import type { NewOpmlList, OpmlListRefusal, OpmlListSummary, Url } from '@wompland/domain';
import {
  TokenRefusedError,
  type Destination,
  type Grant,
  type WompRequest,
} from '@wompland/oidc-client';
import { z } from 'zod';

/** A person waits for these answers. Each is a lookup in OpmlWomp's own database. */
const TIMEOUT_MS = 8_000;

/** What ReaderWomp uses of a list. */
export type ListSummary = Pick<OpmlListSummary, 'id' | 'title' | 'url' | 'feedCount'>;

/**
 * Why OpmlWomp did not do what it was asked:
 * - `disconnected`: the connection is over, so the person has to connect again.
 * - `not-allowed`: an admin of AuthWomp has not approved this, or no longer does.
 * - `no-such-list`: the list is gone, or is not theirs.
 * - `title-taken`, `title-refused`: a new list needs another name.
 * - `unavailable`: OpmlWomp or AuthWomp gave no answer that ReaderWomp can use.
 */
export type ListsProblem =
  'disconnected' | 'not-allowed' | 'no-such-list' | 'title-taken' | 'title-refused' | 'unavailable';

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
  // The pages link to it, so it must not be a script.
  url: z.url({ protocol: /^https?$/ }).transform((url) => url as Url),
  feedCount: z.number(),
});
const listsSchema = z.object({ lists: z.array(listSchema) });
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
      const problem = error instanceof TokenRefusedError ? tokenProblem(error) : 'unavailable';
      throw new ListsError(problem, `Could not ask OpmlWomp for ${path}`, { cause: error });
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

/** What AuthWomp answers when the app or the person may not have the token. The rest is a failure. */
const NOT_ALLOWED = ['invalid_scope', 'invalid_target', 'unauthorized_client'];

function tokenProblem({ code }: TokenRefusedError): ListsProblem {
  if (code === 'invalid_grant') return 'disconnected';
  return NOT_ALLOWED.includes(code) ? 'not-allowed' : 'unavailable';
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
