import type { Subscription } from '@wompland/domain';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import { ListFullError, type List, type ListedFeed } from '../db/lists.ts';
import { DiscoveryError } from '../discover/discover.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { parseListForm, type ListDraft, type ListForm } from '../list-draft.ts';
import { listPath } from '../list-path.ts';
import { NotOpmlError, readOpml } from '../opml/read-opml.ts';
import type { OwnerId } from '../owner.ts';
import { cleanTitle, parseSubscription } from '../subscription.ts';
import { renameFeedPage } from '../ui/feed-form.ts';
import type { Html } from '../ui/layout.ts';
import { editListPage, newListPage, type ListFormProps } from '../ui/list-form.ts';
import { listPage, type ListPageState } from '../ui/list-page.ts';
import { deleteListPage, messagePage, ownListsPage } from '../ui/lists.ts';
import type { AppDeps } from './app.ts';
import { serverOrigin } from './origin.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

/** The environment of the pages where a person manages their lists. */
export interface ManageEnv {
  Variables: { owner: OwnerId };
}

type ManageContext = Context<ManageEnv>;

/** Holds an OPML file with as many feeds as a list may have. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The pages where a person sees and changes their own lists and the feeds in them. */
export function manageRoutes({ store, config, findFeeds, rssCloud }: AppDeps): Hono<ManageEnv> {
  const { lists, usernames } = store;

  const page = (c: Context, body: Html, status: 200 | 400 | 404 | 409 | 413 | 500 = 200) => {
    setPageHeaders(c, pageCsp(config.signIn?.issuer));
    return c.html(body, status);
  };
  const ownList = (c: ManageContext) => lists.getOwned(c.var.owner, c.req.param('id') ?? '');
  const ownFeed = (c: ManageContext, list: List) =>
    lists.getFeed(list, c.req.param('feedId') ?? '');
  const pathOf = ({ owner, slug }: List) => listPath(usernames.publicNameOf(owner), slug);
  const addressOf = (c: Context, list: List) => serverOrigin(c, config) + pathOf(list);
  const announceChange = (list: List) => rssCloud?.announceChange(pathOf(list));

  const showList = (
    c: Context,
    list: List,
    { status = 200, ...state }: ListPageState & { status?: 200 | 400 | 409 } = {},
  ) =>
    page(
      c,
      listPage({ list, address: addressOf(c, list), feeds: lists.feedsOf(list) }, state),
      status,
    );

  /** Saves the form with `save`, which gives the list's id, or else shows it again with what is wrong. */
  async function submitList(
    c: Context,
    save: (draft: ListDraft) => string,
    again: (form: ListFormProps) => Html,
  ): Promise<Response> {
    const values = listFormValues(await c.req.parseBody());
    const parsed = parseListForm(values);
    if (parsed.kind === 'invalid') return page(c, again({ values, errors: parsed.errors }), 400);
    try {
      return c.redirect(`/lists/${save(parsed.draft)}`, 303);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      return page(c, again({ values, errors: { slug: error.message } }), 409);
    }
  }

  function addFeeds(c: Context, list: List, feeds: Subscription[]): Response | Promise<Response> {
    try {
      const added = lists.addFeeds(list, feeds);
      if (added > 0) announceChange(list);
      return c.redirect(`/lists/${list.id}?added=${added}`, 303);
    } catch (error) {
      if (!(error instanceof ListFullError)) throw error;
      return showList(c, list, { status: 409, addError: error.message });
    }
  }

  const routes = new Hono<ManageEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NotFoundError) {
      return page(c, messagePage('Not found', 'You have no such list or feed.'), 404);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return page(c, messagePage('Something went wrong', 'Please try again in a moment.'), 500);
  });
  routes.use(csrf({ origin: (origin, c) => origin === serverOrigin(c, config) }));
  routes.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => page(c, messagePage('Too large', 'Files can be up to 4 MB.'), 413),
    }),
  );

  routes.get('/', (c) => page(c, ownListsPage(lists.listFor(c.var.owner))));
  routes.get('/lists/new', (c) =>
    page(c, newListPage({ values: { title: '', slug: '' }, errors: {} })),
  );
  routes.post('/lists', (c) =>
    submitList(c, (draft) => lists.create(c.var.owner, draft), newListPage),
  );
  routes.get('/lists/:id', (c) =>
    showList(c, ownList(c), { added: addedCount(c.req.query('added')) }),
  );
  routes.get('/lists/:id/edit', (c) => {
    const { id, title, slug } = ownList(c);
    return page(c, editListPage({ values: { title, slug }, errors: {} }, id));
  });
  routes.post('/lists/:id', (c) => {
    const list = ownList(c);
    const save = (draft: ListDraft) => {
      lists.update(list, draft);
      announceChange({ ...list, ...draft });
      return list.id;
    };
    return submitList(c, save, (form) => editListPage(form, list.id));
  });
  routes.get('/lists/:id/delete', (c) => {
    const list = ownList(c);
    return page(c, deleteListPage(list, addressOf(c, list)));
  });
  routes.post('/lists/:id/delete', (c) => {
    lists.delete(ownList(c));
    return c.redirect('/', 303);
  });

  // These answer a form with the list page, so reloading its address shows the list.
  routes.get('/lists/:id/:form{find|feeds|import}', (c) => c.redirect(`/lists/${ownList(c).id}`));

  /** Adds the feed behind an address, or offers a choice when there are several. */
  routes.post('/lists/:id/find', async (c) => {
    const list = ownList(c);
    const typed = text(await c.req.parseBody(), 'address');
    try {
      const found = await findFeeds(typed);
      return found.length === 1 ? addFeeds(c, list, found) : showList(c, list, { typed, found });
    } catch (error) {
      if (!(error instanceof DiscoveryError)) throw error;
      return showList(c, list, { status: 400, typed, addError: error.message });
    }
  });
  routes.post('/lists/:id/feeds', async (c) => {
    const list = ownList(c);
    const { feed = [] } = await c.req.parseBody({ all: true });
    const chosen = [feed].flat().flatMap((value) => chosenFeed(value) ?? []);
    if (chosen.length === 0) return c.redirect(`/lists/${list.id}`, 303);
    return addFeeds(c, list, chosen);
  });
  routes.post('/lists/:id/import', async (c) => {
    const list = ownList(c);
    const { file } = await c.req.parseBody();
    try {
      const { subscriptions } = readOpml(file instanceof File ? await file.text() : '');
      return await addFeeds(c, list, subscriptions);
    } catch (error) {
      if (!(error instanceof NotOpmlError)) throw error;
      return showList(c, list, { status: 400, importError: 'Choose an OPML file.' });
    }
  });
  routes.get('/lists/:id/feeds/:feedId/rename', (c) => {
    const list = ownList(c);
    return page(c, renameFeedPage(list, ownFeed(c, list)));
  });
  routes.post('/lists/:id/feeds/:feedId/rename', async (c) => {
    const list = ownList(c);
    const feed: ListedFeed = ownFeed(c, list);
    const title = cleanTitle(text(await c.req.parseBody(), 'title'));
    if (title === '') return page(c, renameFeedPage(list, feed, 'Enter a title.'), 400);
    lists.renameFeed(list, feed, title);
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/lists/:id/feeds/:feedId/remove', (c) => {
    const list = ownList(c);
    lists.removeFeed(list, ownFeed(c, list));
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.all('*', (c) => page(c, messagePage('Not found', 'There is no page here.'), 404));
  return routes;
}

/** A field that is missing, repeated or a file reads as blank. */
function text(form: Record<string, unknown>, name: string): string {
  const value = form[name];
  return typeof value === 'string' ? value : '';
}

function listFormValues(form: Record<string, unknown>): ListForm {
  return { title: text(form, 'title'), slug: text(form, 'slug') };
}

/** A feed ticked in the dialog, which sends it back as JSON. */
function chosenFeed(value: unknown): Subscription | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return parseSubscription(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/** How many feeds the page before this one added, if it did. */
function addedCount(text: string | undefined): number | undefined {
  return text !== undefined && /^\d{1,4}$/.test(text) ? Number(text) : undefined;
}
