import type {
  NewOpmlList,
  NewOpmlListFeed,
  NewOpmlListShare,
  OpmlListAddition,
  OpmlListContents,
  OpmlListFeed,
  OpmlListFeedChanges,
  OpmlListFolder,
  OpmlListInclude,
  OpmlListRefusal,
  OpmlListSummary,
  SharedWithWomp,
  Url,
} from '@wompland/domain';
import type { PersonCallerEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import {
  ListFullError,
  type AddOutcome,
  type List,
  type ListedFeed,
  type ListedInclude,
  type ListSummary,
} from '../db/lists.ts';
import { DiscoveryError } from '../discover/discover.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { parseListForm } from '../list-draft.ts';
import {
  BlankTitleError,
  IncludesItselfError,
  ListEditor,
  requiredTitle,
  type Addition,
} from '../list-editor.ts';
import { ownerId } from '../owner.ts';
import { wompsReading } from '../sharing.ts';
import type { AppDeps, SignIn } from './app.ts';
import { serverOrigin } from './origin.ts';

const MAX_BODY_BYTES = 64 * 1024;

const newList: z.ZodType<NewOpmlList> = z.object({
  title: z.string(),
  slug: z.string().exactOptional(),
  private: z.boolean().exactOptional(),
});
const newShare: z.ZodType<NewOpmlListShare> = z.object({ url: z.string() });
const folderChoice = z.union([
  z.strictObject({ id: z.string() }),
  z.strictObject({ title: z.string() }),
]);
const newFeed: z.ZodType<NewOpmlListFeed> = z.object({
  address: z.string(),
  folder: folderChoice.exactOptional(),
});
const feedChanges: z.ZodType<OpmlListFeedChanges> = z.object({
  title: z.string().exactOptional(),
  folder: folderChoice.nullable().exactOptional(),
});
const folderTitle = z.object({ title: z.string() });

/** The request says something the API does not take. The message says what. */
class InvalidRequestError extends Error {}

/** OpmlWomp cannot share lists with the womp that the request names. */
class UnknownWompError extends Error {
  constructor() {
    super('OpmlWomp cannot share lists with the app at that address.');
  }
}

type ApiContext = Context<PersonCallerEnv>;

/**
 * What other womps may do with a person's lists, at `/api/lists`. docs/API.md describes it, and
 * `@wompland/domain` has its types.
 */
export function listApiRoutes(deps: AppDeps, signIn: SignIn): Hono<PersonCallerEnv> {
  const { store, config } = deps;
  const { lists } = store;
  const editor = new ListEditor(deps);
  const mayRead = signIn.requirePersonToken('opmlwomp.lists.read');
  const mayWrite = signIn.requirePersonToken('opmlwomp.lists.write');
  const mayShare = signIn.requirePersonToken('opmlwomp.lists.share');

  const callerOf = (c: ApiContext) => ownerId(c.var.caller.sub);
  const ownList = (c: ApiContext) => lists.getOwned(callerOf(c), c.req.param('id') ?? '');
  const summaryOf = (c: ApiContext, list: ListSummary): OpmlListSummary => ({
    id: list.id,
    title: list.title,
    slug: list.slug,
    url: (serverOrigin(c, config) + editor.pathOf(list)) as Url,
    updatedAt: list.updatedAt.toISOString(),
    feedCount: list.feedCount,
    private: list.isPrivate,
    sharedWith: wompsReading(list, deps).map(sharedWomp),
  });
  const contentsOf = (c: ApiContext, list: List): OpmlListContents => {
    const { subscriptions, folders, includes } = lists.contentsOf(list);
    const feeds = [...subscriptions, ...folders.flatMap((folder) => folder.subscriptions)];
    return {
      ...summaryOf(c, { ...list, feedCount: feeds.length, includeCount: includes.length }),
      folders: folders.map(({ id, title }) => ({ id, title })),
      feeds: feeds.map(sharedFeed),
      includes: includes.map(sharedInclude),
    };
  };
  const folderTitled = (list: List, title: string): OpmlListFolder | undefined => {
    const folder = lists.contentsOf(list).folders.find((one) => one.title === title);
    return folder && { id: folder.id, title };
  };
  const additionOf = (list: List, added: Addition): OpmlListAddition => {
    switch (added.kind) {
      case 'choices':
        return {
          kind: 'choices',
          choices: added.feeds.map(({ title, feedUrl, siteUrl }) => ({
            title,
            feedUrl,
            ...(siteUrl !== undefined && { siteUrl }),
          })),
        };
      case 'feed': {
        const feed = lists.findFeed(list, added.feedUrl);
        if (feed === undefined) throw new Error(`The feed just added to ${list.id} is not there`);
        return { kind: 'feed', outcome: feedOutcome(added.outcome), feed: sharedFeed(feed) };
      }
      case 'list': {
        const include = lists.findInclude(list, added.url);
        if (include === undefined) throw new Error(`${list.id} lacks the list just included`);
        const outcome = added.outcome.included > 0 ? 'added' : 'kept';
        return { kind: 'include', outcome, include: sharedInclude(include) };
      }
    }
  };

  const routes = new Hono<PersonCallerEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    const refused = refusalOf(error);
    if (refused !== undefined) return c.json(refused.refusal, refused.status);
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json(refusal('failed', 'Something went wrong in OpmlWomp.'), 500);
  });
  routes.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
    c.header('Vary', 'Authorization', { append: true });
  });
  routes.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json(refusal('too-large', 'The request is too large.'), 413),
    }),
  );

  routes.get('/', mayRead, (c) =>
    c.json({ lists: lists.listFor(callerOf(c)).map((list) => summaryOf(c, list)) }),
  );
  routes.post('/', mayWrite, async (c) => {
    const { title, slug = '', private: isPrivate = false } = await bodyOf(c, newList);
    const parsed = parseListForm({ title, slug });
    if (parsed.kind === 'invalid') {
      throw new InvalidRequestError(Object.values(parsed.errors).join(' '));
    }
    const owner = callerOf(c);
    const existing = lists.findBySlug(owner, parsed.draft.slug);
    // A womp that asked for a private list must not go on to fill a public one.
    if (existing?.title === parsed.draft.title && existing.isPrivate === isPrivate) {
      return c.json(contentsOf(c, existing));
    }
    const id = lists.create(owner, parsed.draft, { isPrivate });
    return c.json(contentsOf(c, lists.getOwned(owner, id)), 201);
  });
  routes.get('/:id', mayRead, (c) => c.json(contentsOf(c, ownList(c))));

  routes.post('/:id/shares', mayShare, async (c) => {
    const { url } = await bodyOf(c, newShare);
    const list = ownList(c);
    const origin = URL.parse(url)?.origin;
    const womp = config.sharingWomps.find((one) => one.url === origin);
    if (womp === undefined) throw new UnknownWompError();
    const isNew = editor.share(list, womp);
    return c.json(sharedWomp(womp), isNew ? 201 : 200);
  });

  routes.post('/:id/feeds', mayWrite, async (c) => {
    const wanted = await bodyOf(c, newFeed);
    const list = ownList(c);
    const added = additionOf(list, await editor.addFrom(list, wanted, serverOrigin(c, config)));
    return c.json(added, added.kind !== 'choices' && added.outcome === 'added' ? 201 : 200);
  });
  routes.patch('/:id/feeds/:feedId', mayWrite, async (c) => {
    const changes = await bodyOf(c, feedChanges);
    const list = ownList(c);
    const feed = lists.getFeed(list, c.req.param('feedId'));
    const { title = feed.title, folder = folderOf(feed) } = changes;
    editor.editFeed(list, feed, { title, folder: folder ?? undefined });
    return c.json(sharedFeed(lists.getFeed(list, feed.id)));
  });
  routes.delete('/:id/feeds/:feedId', mayWrite, (c) => {
    editor.removeFeed(ownList(c), c.req.param('feedId'));
    return c.body(null, 204);
  });

  routes.post('/:id/folders', mayWrite, async (c) => {
    const title = requiredTitle((await bodyOf(c, folderTitle)).title);
    const list = ownList(c);
    const existing = folderTitled(list, title);
    if (existing !== undefined) return c.json(existing);
    editor.createFolder(list, title);
    return c.json(folderTitled(list, title), 201);
  });
  routes.patch('/:id/folders/:folderId', mayWrite, async (c) => {
    const { title } = await bodyOf(c, folderTitle);
    const list = ownList(c);
    const folder = lists.getFolder(list, c.req.param('folderId'));
    editor.renameFolder(list, folder, title);
    return c.json({ id: folder.id, title: lists.getFolder(list, folder.id).title });
  });
  routes.delete('/:id/folders/:folderId', mayWrite, (c) => {
    editor.deleteFolder(ownList(c), c.req.param('folderId'));
    return c.body(null, 204);
  });
  return routes;
}

async function bodyOf<T>(c: ApiContext, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new InvalidRequestError('Send JSON.');
    throw error;
  });
  const { success, data, error } = schema.safeParse(body);
  if (success) return data;
  const fields = new Set(error.issues.map(({ path }) => path.join('.') || 'the body'));
  throw new InvalidRequestError(`Missing or wrong: ${[...fields].join(', ')}.`);
}

function sharedFeed({
  id,
  title,
  feedUrl,
  siteUrl,
  description,
  folderId,
}: ListedFeed): OpmlListFeed {
  return {
    id,
    title,
    feedUrl,
    ...(siteUrl !== undefined && { siteUrl }),
    ...(description !== undefined && { description }),
    folderId: folderId ?? null,
  };
}

const sharedWomp = ({ name, url }: SharedWithWomp): SharedWithWomp => ({ name, url });

const sharedInclude = ({ id, title, url }: ListedInclude): OpmlListInclude => ({ id, title, url });

const folderOf = ({ folderId }: ListedFeed) => (folderId === undefined ? null : { id: folderId });

function feedOutcome({ added, filed }: AddOutcome): 'added' | 'filed' | 'kept' {
  if (added > 0) return 'added';
  return filed > 0 ? 'filed' : 'kept';
}

const refusal = (error: OpmlListRefusal['error'], message: string): OpmlListRefusal => ({
  error,
  message,
});

const NOT_FOUND = {
  list: refusal('no-such-list', 'You have no such list.'),
  feed: refusal('no-such-feed', 'The list has no such feed.'),
  folder: refusal('no-such-folder', 'The list has no such folder.'),
};

/** The answer to a request that cannot be done as it is, or undefined when OpmlWomp is at fault. */
function refusalOf(
  error: Error,
): { status: 400 | 404 | 409 | 422; refusal: OpmlListRefusal } | undefined {
  const { message } = error;
  if (error instanceof NotFoundError && error.what !== 'include') {
    return { status: 404, refusal: NOT_FOUND[error.what] };
  }
  if (error instanceof InvalidRequestError || error instanceof BlankTitleError) {
    return { status: 400, refusal: refusal('invalid-request', message) };
  }
  if (error instanceof ConflictError) return { status: 409, refusal: refusal('taken', message) };
  if (error instanceof ListFullError) {
    return { status: 409, refusal: refusal('list-full', message) };
  }
  if (error instanceof DiscoveryError) {
    return { status: 422, refusal: refusal('nothing-found', message) };
  }
  if (error instanceof UnknownWompError) {
    return { status: 422, refusal: refusal('unknown-womp', message) };
  }
  if (error instanceof IncludesItselfError) {
    return { status: 422, refusal: refusal('includes-itself', message) };
  }
  return undefined;
}
