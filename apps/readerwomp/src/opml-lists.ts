import type {
  FolderChoice,
  NewOpmlList,
  NewOpmlListFeed,
  NewOpmlListShare,
  OpmlListContents,
  OpmlListFeed,
  OpmlListFeedChanges,
  OpmlListRefusal,
  OpmlListSummary,
  PersonScope,
  Url,
} from '@wompland/domain';
import type { Destination, Grant, WompRequest } from '@wompland/oidc-client';
import { z } from 'zod';

import { withBody } from './with-body.ts';
import { suppliedAddress, webAddress } from './web-address.ts';
import { problemOfFailedCall, type WompProblem } from './womp-problem.ts';

/** A person waits for these answers. Each is a lookup in OpmlWomp's own database. */
const TIMEOUT_MS = 8_000;
/** OpmlWomp looks for the feed at the address first, for up to 20 seconds. */
const ADD_FEED_TIMEOUT_MS = 25_000;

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

/**
 * OpmlWomp, or ReaderWomp itself, does not make a change to a list. The message is for the person.
 */
export class EditRefusedError extends Error {}

/** One list of the person who gave the grant. */
export interface OwnList {
  grant: Grant;
  listId: string;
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
const refusalSchema = z.object({ error: z.string(), message: z.string().catch('') });
const additionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('feed'),
    outcome: z.enum(['added', 'filed', 'kept']),
    feed: z.object({
      id: z.string(),
      title: z.string(),
      feedUrl: webAddress,
      folderId: z.string().nullable(),
    }),
  }),
  z.object({ kind: z.literal('include') }),
  z.object({
    kind: z.literal('choices'),
    choices: z.array(z.object({ title: z.string(), feedUrl: webAddress })),
  }),
]);

/** What came of adding a feed. See `OpmlListAddition`. */
export type Addition = z.infer<typeof additionSchema>;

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

  /**
   * Adds the feed at an address to a list. A folder that the list lacks is made. This and the
   * changes below fail with an `EditRefusedError` when OpmlWomp does not make the change.
   */
  addFeed(list: OwnList, address: string, folder?: FolderChoice): Promise<Addition> {
    const feed: NewOpmlListFeed = { address, ...(folder && { folder }) };
    return this.edit(list, 'feeds', {
      method: 'POST',
      body: feed,
      answer: additionSchema,
      timeoutMs: ADD_FEED_TIMEOUT_MS,
    });
  }

  async changeFeed(list: OwnList, feedId: string, changes: OpmlListFeedChanges): Promise<void> {
    await this.edit(list, `feeds/${encodeURIComponent(feedId)}`, {
      method: 'PATCH',
      body: changes,
      answer: z.unknown(),
    });
  }

  /** Does nothing when it is gone. */
  async removeFeed(list: OwnList, feedId: string): Promise<void> {
    await this.edit(list, `feeds/${encodeURIComponent(feedId)}`, REMOVAL);
  }

  /** Does nothing when the list has a folder with this title. */
  async addFolder(list: OwnList, title: string): Promise<void> {
    await this.edit(list, 'folders', { method: 'POST', body: { title }, answer: z.unknown() });
  }

  async renameFolder(list: OwnList, folderId: string, title: string): Promise<void> {
    await this.edit(list, `folders/${encodeURIComponent(folderId)}`, {
      method: 'PATCH',
      body: { title },
      answer: z.unknown(),
    });
  }

  /** Leaves its feeds in the list. Does nothing when it is gone. */
  async removeFolder(list: OwnList, folderId: string): Promise<void> {
    await this.edit(list, `folders/${encodeURIComponent(folderId)}`, REMOVAL);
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
    const { status, body } = await this.send(grant, {
      path,
      scope: change?.scope ?? 'opmlwomp.lists.read',
      request: change && withBody('POST', change.body),
    });
    if (isSuccess(status)) return parsed(answer, { path, body });
    throw new ListsError(refusedBecause(status, body), `OpmlWomp answered ${status} to ${path}`);
  }

  private async edit<Answer>(
    { grant, listId }: OwnList,
    part: string,
    { method, body: change, answer, timeoutMs }: Edit<Answer>,
  ): Promise<Answer> {
    const path = `/api/lists/${encodeURIComponent(listId)}/${part}`;
    const { status, body } = await this.send(grant, {
      path,
      scope: 'opmlwomp.lists.write',
      request: change === undefined ? { method } : withBody(method, change),
      timeoutMs,
    });
    if (isSuccess(status)) return parsed(answer, { path, body });
    const refusal = refusalSchema.safeParse(body).data;
    if (refusal?.error === 'no-such-list') {
      throw new ListsError('no-such-list', `OpmlWomp has no list for ${method} ${path}`);
    }
    if (EDIT_REFUSALS.includes(status) && refusal?.message) {
      throw new EditRefusedError(refusal.message);
    }
    const problem = status === 403 ? 'not-allowed' : 'unavailable';
    throw new ListsError(problem, `OpmlWomp answered ${status} to ${method} ${path}`);
  }

  private async send(
    grant: Grant,
    { path, scope, request, timeoutMs = TIMEOUT_MS }: Sending,
  ): Promise<{ status: number; body: unknown }> {
    const send = this.opmlWomp.forPerson(grant, scope);
    try {
      const response = await send(path, { ...request, signal: AbortSignal.timeout(timeoutMs) });
      const { status } = response;
      return { status, body: status === 204 ? undefined : await response.json() };
    } catch (error) {
      throw unusable(path, error);
    }
  }
}

interface Question<Answer> {
  path: string;
  answer: z.ZodType<Answer>;
  /** What to send there, and what that takes. Without it, the question only reads. */
  change?: { scope: PersonScope; body: NewOpmlList | NewOpmlListShare };
}

/** A change to what is in a list. */
interface Edit<Answer> {
  method: 'POST' | 'PATCH' | 'DELETE';
  body?: object;
  answer: z.ZodType<Answer>;
  timeoutMs?: number;
}

interface Sending {
  path: string;
  scope: PersonScope;
  request: WompRequest | undefined;
  timeoutMs?: number | undefined;
}

const REMOVAL: Edit<unknown> = { method: 'DELETE', answer: z.unknown() };

/** The answers of apps/opmlwomp/docs/API.md that say what is wrong with a change. */
const EDIT_REFUSALS = [400, 404, 409, 422];

const isSuccess = (status: number) => status >= 200 && status < 300;

function parsed<Answer>(
  schema: z.ZodType<Answer>,
  { path, body }: { path: string; body: unknown },
): Answer {
  try {
    return schema.parse(body);
  } catch (error) {
    throw unusable(path, error);
  }
}

const unusable = (path: string, cause: unknown) =>
  new ListsError(problemOfFailedCall(cause), `Could not ask OpmlWomp for ${path}`, { cause });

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
