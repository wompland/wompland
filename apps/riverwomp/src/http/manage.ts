import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import type { River } from '../db/store.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { OwnerId } from '../owner.ts';
import {
  formForPublishedList,
  parseRiverForm,
  type RiverDraft,
  type RiverForm,
} from '../river-draft.ts';
import { fetchOpmlLists } from '../tubewomp.ts';
import {
  editRiverPage,
  newRiverPage,
  type RiverFormProps,
  type TubeWompOffer,
} from '../ui/river-form.ts';
import type { Html } from '../ui/layout.ts';
import { deleteRiverPage, messagePage, ownRiversPage, type OwnRiver } from '../ui/rivers.ts';
import type { AppDeps } from './app.ts';
import { managementCsp, setPageHeaders } from './csp.ts';
import { serverOrigin } from './origin.ts';
import { shownRiver } from './shown-river.ts';

/** The environment of the pages where a person manages their rivers. */
export interface ManageEnv {
  Variables: { owner: OwnerId };
}

/** Many times the longest form the fields allow. */
const MAX_FORM_BYTES = 64 * 1024;

/** The pages where a person sees, adds, changes and deletes their own rivers. */
export function manageRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { store } = deps;
  const page = (c: Context, body: Html, status: 200 | 400 | 404 | 409 | 500 = 200) => {
    setPageHeaders(c, managementCsp(deps.config.signIn?.issuer));
    c.header('Cache-Control', 'private, no-cache');
    return c.html(body, status);
  };

  /**
   * Saves the form with `save`, or else shows it again with what is wrong. A river that
   * names a new list, or stops naming one, changes what the poller fetches.
   */
  async function submit(
    c: Context,
    save: (draft: RiverDraft) => void,
    again: (form: RiverFormProps) => Html | Promise<Html>,
  ): Promise<Response> {
    const values = formValues(await c.req.parseBody());
    const parsed = parseRiverForm(values);
    if (parsed.kind === 'invalid')
      return page(c, await again({ values, errors: parsed.errors }), 400);
    try {
      save(parsed.draft);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      return page(c, await again({ values, errors: { slug: error.message } }), 409);
    }
    deps.syncLists();
    return c.redirect('/', 303);
  }

  /** The form works without TubeWomp, so a failure there is only logged and said. */
  async function offer(c: Context<ManageEnv>): Promise<TubeWompOffer> {
    const { tubewompUrl, userAgent } = deps.config;
    const token = await deps.signIn?.accessToken(c);
    if (tubewompUrl === undefined || token === undefined) return { kind: 'off' };
    const followed = new Set(store.rivers.listFor(c.var.owner).map((river) => river.opmlUrl));
    try {
      const lists = await fetchOpmlLists(tubewompUrl, token, userAgent);
      return {
        kind: 'lists',
        lists: lists.filter(({ url }) => !followed.has(url)).map(formForPublishedList),
      };
    } catch (error) {
      log.error('Could not get the OPML lists from TubeWomp', error);
      return { kind: 'unreachable' };
    }
  }

  const routes = new Hono<ManageEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NotFoundError) {
      return page(c, messagePage('Not found', 'You have no such river.'), 404);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return page(c, messagePage('Something went wrong', 'Please try again in a moment.'), 500);
  });
  routes.use(csrf({ origin: (origin, c) => `${origin}/` === serverOrigin(c, deps.config).base }));
  routes.use(bodyLimit({ maxSize: MAX_FORM_BYTES }));

  routes.get('/', (c) => {
    const { owner } = c.var;
    const rivers = store.rivers.listFor(owner).map((river) => ownRiver(deps, river));
    return page(c, ownRiversPage(store.usernames.publicNameOf(owner), rivers, new Date()));
  });
  routes.get('/rivers/new', async (c) =>
    page(c, newRiverPage({ values: formValues(c.req.query()), errors: {} }, await offer(c))),
  );
  routes.post('/rivers', (c) =>
    submit(
      c,
      (draft) => void store.rivers.create(c.var.owner, draft),
      async (form) => newRiverPage(form, await offer(c)),
    ),
  );
  routes.get('/rivers/:id/edit', (c) => {
    const river = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    return page(c, editRiverPage({ values: valuesOf(river), errors: {} }, river.id));
  });
  routes.post('/rivers/:id', (c) => {
    const { id } = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    return submit(
      c,
      (draft) => store.rivers.update(c.var.owner, id, draft),
      (form) => editRiverPage(form, id),
    );
  });
  routes.get('/rivers/:id/delete', (c) => {
    const river = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    return page(c, deleteRiverPage(shownRiver(store, river), river.id));
  });
  routes.post('/rivers/:id/delete', (c) => {
    store.rivers.delete(c.var.owner, c.req.param('id'));
    deps.syncLists();
    return c.redirect('/', 303);
  });
  routes.all('*', (c) => page(c, messagePage('Not found', 'There is no page here.'), 404));
  return routes;
}

/** A field that is missing, repeated or a file reads as blank. */
function formValues(form: Record<string, unknown>): RiverForm {
  const text = (name: string) => (typeof form[name] === 'string' ? form[name] : '');
  return {
    url: text('url'),
    slug: text('slug'),
    title: text('title'),
    description: text('description'),
  };
}

function valuesOf({ opmlUrl, slug, title, description }: River): RiverForm {
  return { url: opmlUrl, slug, title: title ?? '', description: description ?? '' };
}

function ownRiver({ store }: AppDeps, river: River): OwnRiver {
  const list = store.lists.get(river.opmlUrl);
  return {
    ...shownRiver(store, river),
    id: river.id,
    feedCount: store.lists.feedUrls(river.opmlUrl).length,
    whenChecked: list?.whenChecked ?? null,
    error: list?.errorString ?? null,
  };
}
