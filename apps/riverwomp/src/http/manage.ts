import type { PublishedOpmlList } from '@wompland/domain';
import { log } from '@wompland/telemetry';
import { pageCsp } from '@wompland/pages';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import type { ListWomp } from '../config.ts';
import type { River } from '../db/store.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { OwnerId } from '../owner.ts';
import {
  formForPublishedList,
  parseRiverForm,
  type RiverDraft,
  type RiverForm,
} from '../river-draft.ts';
import { fetchOpmlLists } from '../opml-lists.ts';
import {
  editRiverPage,
  newRiverPage,
  type ListOffer,
  type RiverFormProps,
} from '../ui/river-form.ts';
import type { Html } from '../ui/layout.ts';
import { deleteRiverPage, messagePage, ownRiversPage, type OwnRiver } from '../ui/rivers.ts';
import type { AppDeps } from './app.ts';
import { setPageHeaders } from './csp.ts';
import { makerName } from './maker-name.ts';
import { serverOrigin } from './origin.ts';
import { shownRiver } from './shown-river.ts';

/** The environment of the pages where a person manages their rivers. */
export interface ManageEnv {
  Variables: { owner: OwnerId };
}

/** What a form is for. */
interface Submission {
  isPrivate: boolean;
  save: (draft: RiverDraft) => void;
  again: (form: RiverFormProps) => Html | Promise<Html>;
}

/** Many times the longest form the fields allow. */
const MAX_FORM_BYTES = 64 * 1024;

/** The pages where a person sees, adds, changes and deletes their own rivers. */
export function manageRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { store } = deps;

  /** Has the river's list read, unless RiverWomp has it already. The page does not wait. */
  const follow = (owner: OwnerId, opmlUrl: string) => {
    deps.syncLists();
    const rivers = store.rivers.listFor(owner).filter((river) => river.opmlUrl === opmlUrl);
    if (rivers.some((river) => shownRiver(store, river).reading.state !== 'read'))
      void deps.readList(opmlUrl);
  };

  const page = (c: Context, body: Html, status: 200 | 400 | 404 | 409 | 500 = 200) => {
    setPageHeaders(c, pageCsp(deps.config.signIn?.issuer));
    c.header('Cache-Control', 'private, no-cache');
    return c.html(body, status);
  };

  /**
   * Saves the form with `save`, or else shows it again with what is wrong. A river that
   * names a new list, or stops naming one, changes what the poller fetches. `isPrivate` is
   * for a form that does not say.
   */
  async function submit(
    c: Context<ManageEnv>,
    { isPrivate, save, again }: Submission,
  ): Promise<Response> {
    const values = formValues(await c.req.parseBody(), isPrivate);
    const parsed = parseRiverForm(values);
    if (parsed.kind === 'invalid')
      return page(c, await again({ values, errors: parsed.errors }), 400);
    try {
      save(parsed.draft);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      return page(c, await again({ values, errors: { slug: error.message } }), 409);
    }
    follow(c.var.owner, parsed.draft.opmlUrl);
    return c.redirect('/', 303);
  }

  /** What each womp has for the person, all asked at once. */
  async function offers(c: Context<ManageEnv>): Promise<ListOffer[]> {
    const { signIn } = deps;
    const grant = await signIn?.signInGrant(c);
    if (signIn === undefined || grant === undefined) return [];
    const followed = new Set(store.rivers.listFor(c.var.owner).map((river) => river.opmlUrl));
    const listsOn = async ({ url, scope }: ListWomp) =>
      fetchOpmlLists(signIn.destination(url).forPerson(grant, scope), deps.config.userAgent);
    return Promise.all(
      deps.config.listWomps.map((womp) => offerFrom(womp.name, listsOn(womp), followed)),
    );
  }

  /** The form works without the other womp, so a failure there is only logged and said. */
  async function offerFrom(
    name: string,
    published: Promise<PublishedOpmlList[]>,
    followed: Set<string>,
  ): Promise<ListOffer> {
    try {
      const unfollowed = (await published).filter((list) => !followed.has(list.url));
      return { kind: 'lists', womp: name, lists: unfollowed.map(formForPublishedList) };
    } catch (error) {
      log.error(`Could not get the OPML lists from ${name}`, error);
      return { kind: 'unreachable', womp: name };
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
    page(
      c,
      newRiverPage({ values: formValues(c.req.query(), false), errors: {} }, await offers(c)),
    ),
  );
  routes.post('/rivers', (c) =>
    submit(c, {
      isPrivate: false,
      save: (draft) => void store.rivers.create(c.var.owner, draft),
      again: async (form) => newRiverPage(form, await offers(c)),
    }),
  );
  routes.get('/rivers/:id/edit', (c) => {
    const river = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    return page(
      c,
      editRiverPage(
        { values: valuesOf(river), errors: {}, hasPrivateList: hasPrivateList(deps, river) },
        river.id,
      ),
    );
  });
  routes.post('/rivers/:id', (c) => {
    const river = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    const { id, isPrivate } = river;
    return submit(c, {
      isPrivate,
      save: (draft) => store.rivers.update(c.var.owner, id, draft),
      again: (form) => editRiverPage({ ...form, hasPrivateList: hasPrivateList(deps, river) }, id),
    });
  });
  routes.get('/rivers/:id/delete', (c) => {
    const river = store.rivers.getOwned(c.var.owner, c.req.param('id'));
    return page(c, deleteRiverPage(ownRiver(deps, river)));
  });
  routes.post('/rivers/:id/delete', (c) => {
    store.rivers.delete(c.var.owner, c.req.param('id'));
    deps.syncLists();
    return c.redirect('/', 303);
  });
  routes.all('*', (c) => page(c, messagePage('Not found', 'There is no page here.'), 404));
  return routes;
}

/** A field that is missing, repeated or a file reads as blank, or for the visibility as `isPrivate`. */
function formValues(form: Record<string, unknown>, isPrivate: boolean): RiverForm {
  const text = (name: string) => (typeof form[name] === 'string' ? form[name] : '');
  return {
    url: text('url'),
    slug: text('slug'),
    title: text('title'),
    description: text('description'),
    isPrivate: isPrivate ? text('visibility') !== 'public' : text('visibility') === 'private',
  };
}

function valuesOf({ opmlUrl, slug, title, description, isPrivate }: River): RiverForm {
  return { url: opmlUrl, slug, title: title ?? '', description: description ?? '', isPrivate };
}

const hasPrivateList = ({ store }: Pick<AppDeps, 'store'>, { owner, opmlUrl }: River) =>
  store.privateLists.isReadFor(owner, opmlUrl);

function ownRiver({ store, config }: AppDeps, river: River): OwnRiver {
  const shown = shownRiver(store, river);
  return {
    ...shown,
    hasPrivateList: hasPrivateList({ store }, river),
    id: river.id,
    madeBy: makerName(config, river),
    feedCount: store.lists.feedUrls(shown.copy.key).length,
    whenChecked: store.lists.get(shown.copy.key)?.whenChecked ?? null,
  };
}
