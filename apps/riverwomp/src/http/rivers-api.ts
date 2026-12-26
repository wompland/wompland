import { setTimeout } from 'node:timers/promises';
import type { NewRiver, RiverRefusal, RiverSummary, Url } from '@wompland/domain';
import type { PersonCallerEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { River, Store } from '../db/store.ts';
import { NotFoundError } from '../errors.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import {
  parseRiverForm,
  RIVER_FIELD_LIMITS,
  slugFromText,
  slugFromUrl,
  type RiverDraft,
} from '../river-draft.ts';
import type { AppDeps, SignIn } from './app.ts';
import { makerName } from './maker-name.ts';
import { serverOrigin } from './origin.ts';
import { riverFeeds } from './river-feeds.ts';
import { riverPosts, type PageRequest } from './river-posts.ts';
import { shownRiver } from './shown-river.ts';

const MAX_BODY_BYTES = 64 * 1024;

/**
 * How long making a river waits until its list is read, so that the womp hears whether it can be.
 * A list that takes longer is still read.
 */
const LIST_WAIT_MS = 5_000;

/** How long a refresh waits for the list and the new feed. They are still read after that. */
const REFRESH_WAIT_MS = 20_000;

const newRiver: z.ZodType<NewRiver> = z.object({
  listUrl: z.string(),
  title: z.string().exactOptional(),
  description: z.string().exactOptional(),
});

const refreshRequest = z.object({ feedUrl: z.string() });

const pageRequest = z.object({
  after: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const CURSOR_TOO_OLD =
  'RiverWomp does not know any more what changed since this cursor. Start again without one.';

/** The request says something the API does not take. The message says what. */
class InvalidRequestError extends Error {}

type ApiContext = Context<PersonCallerEnv>;

/**
 * What other womps may do with a person's rivers, at `/api/rivers`. docs/API.md describes it,
 * and `@wompland/domain` has its types. A womp makes only private rivers, and removes only
 * those it made.
 */
export function riversApiRoutes(deps: AppDeps, signIn: SignIn): Hono<PersonCallerEnv> {
  const { rivers } = deps.store;
  const mayRead = signIn.requirePersonToken('riverwomp.rivers.read');
  const mayWrite = signIn.requirePersonToken('riverwomp.rivers.write');

  const callerOf = (c: ApiContext) => ownerId(c.var.caller.sub);
  const isRemovable = (c: ApiContext, { isPrivate, madeBy }: River) =>
    isPrivate && madeBy === c.var.caller.clientId;
  const listCopyOf = (c: ApiContext, id: string) =>
    deps.store.visibility.copyShownBy(rivers.getOwned(callerOf(c), id));
  const summaryOf = (c: ApiContext, river: River): RiverSummary => {
    const { path, title, opmlUrl, reading } = shownRiver(deps.store, river);
    const madeBy = makerName(deps.config, river);
    return {
      id: river.id,
      title,
      url: new URL(path, serverOrigin(c, deps.config).base).href as Url,
      listUrl: opmlUrl,
      private: river.isPrivate,
      list: reading,
      madeBy: madeBy === undefined ? null : { name: madeBy },
      removable: isRemovable(c, river),
    };
  };

  const routes = new Hono<PersonCallerEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NotFoundError) {
      return c.json(refusal('no-such-river', 'You have no such river.'), 404);
    }
    if (error instanceof InvalidRequestError) {
      return c.json(refusal('invalid-request', error.message), 400);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json(refusal('failed', 'Something went wrong in RiverWomp.'), 500);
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
    c.json({ rivers: rivers.listFor(callerOf(c)).map((river) => summaryOf(c, river)) }),
  );
  routes.post('/', mayWrite, async (c) => {
    const owner = callerOf(c);
    const draft = privateDraft(deps.store, owner, await bodyOf(c, newRiver));
    const existing = rivers.listFor(owner).find((river) => river.opmlUrl === draft.opmlUrl);
    const river = existing ?? rivers.create(owner, draft, c.var.caller.clientId);
    if (existing === undefined) deps.syncLists();
    if (shownRiver(deps.store, river).reading.state !== 'read') {
      await Promise.race([deps.readList(river.opmlUrl), setTimeout(LIST_WAIT_MS)]);
    }
    const status = existing === undefined ? 201 : 200;
    return c.json(summaryOf(c, rivers.getOwned(owner, river.id)), status);
  });
  routes.get('/:id', mayRead, (c) =>
    c.json(summaryOf(c, rivers.getOwned(callerOf(c), c.req.param('id')))),
  );
  routes.get('/:id/feeds', mayRead, async (c) =>
    c.json(await riverFeeds(deps.store, listCopyOf(c, c.req.param('id')))),
  );
  routes.post('/:id/refresh', mayWrite, async (c) => {
    const river = rivers.getOwned(callerOf(c), c.req.param('id'));
    const { feedUrl } = await bodyOf(c, refreshRequest);
    await Promise.race([
      deps.readNewFeed(river, feedUrl),
      setTimeout(REFRESH_WAIT_MS, undefined, { ref: false }),
    ]);
    return c.body(null, 204);
  });
  routes.get('/:id/posts', mayRead, (c) => {
    const page = riverPosts(deps.store, listCopyOf(c, c.req.param('id')), pageRequestOf(c));
    if (page === 'cursor-too-old') return c.json({ error: page, message: CURSOR_TOO_OLD }, 410);
    return c.json(page);
  });
  routes.delete('/:id', mayWrite, (c) => {
    const owner = callerOf(c);
    const river = rivers.listFor(owner).find(({ id }) => id === c.req.param('id'));
    if (river === undefined) return c.body(null, 204);
    if (!isRemovable(c, river)) {
      const why = 'Only a private river that this app made can be removed here.';
      return c.json(refusal('not-removable', why), 409);
    }
    rivers.delete(owner, river.id);
    deps.syncLists();
    return c.body(null, 204);
  });
  return routes;
}

async function bodyOf<Asked>(c: ApiContext, schema: z.ZodType<Asked>): Promise<Asked> {
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new InvalidRequestError('Send JSON.');
    throw error;
  });
  return parsed(schema, body);
}

const pageRequestOf = (c: ApiContext): PageRequest => parsed(pageRequest, c.req.query());

function parsed<Asked>(schema: z.ZodType<Asked>, asked: unknown): Asked {
  const { success, data, error } = schema.safeParse(asked);
  if (success) return data;
  const fields = new Set(error.issues.map(({ path }) => path.join('.') || 'the body'));
  throw new InvalidRequestError(`Missing or wrong: ${[...fields].join(', ')}.`);
}

/** The rules for each field are those of RiverWomp's own form. */
function privateDraft(store: Store, owner: OwnerId, asked: NewRiver): RiverDraft {
  const { listUrl, title = '', description = '' } = asked;
  const parsed = parseRiverForm({
    url: listUrl,
    slug: freeSlug(store, owner, slugFor(listUrl, title)),
    title,
    description,
    isPrivate: true,
  });
  if (parsed.kind === 'valid') return parsed.draft;
  throw new InvalidRequestError(Object.values(parsed.errors).join(' '));
}

function slugFor(listUrl: string, title: string): string {
  const url = URL.parse(listUrl);
  return slugFromText(title) || (url && slugFromUrl(url)) || 'river';
}

/** The slug, or else the first of `slug-2`, `slug-3` and so on that the person does not use. */
function freeSlug({ rivers }: Store, owner: OwnerId, slug: string): string {
  const used = new Set(rivers.listFor(owner).map((river) => river.slug));
  for (let n = 1; ; n++) {
    const ending = n === 1 ? '' : `-${n}`;
    const candidate = slug.slice(0, RIVER_FIELD_LIMITS.slug - ending.length) + ending;
    if (!used.has(candidate)) return candidate;
  }
}

const refusal = (error: RiverRefusal['error'], message: string): RiverRefusal => ({
  error,
  message,
});
