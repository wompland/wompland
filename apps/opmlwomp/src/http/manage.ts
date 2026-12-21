import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import { ListFullError, type AddOutcome, type List, type ListContents } from '../db/lists.ts';
import { DiscoveryError } from '../discover/discover.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { parseListForm, type ListDraft, type ListForm } from '../list-draft.ts';
import { listPath, parseListPath } from '../list-path.ts';
import type { OpmlInclude } from '../opml/opml-list.ts';
import { NotOpmlError, readOpml } from '../opml/read-opml.ts';
import type { OwnerId } from '../owner.ts';
import { cleanTitle, parseSubscription, type Feed } from '../subscription.ts';
import { editFeedPage } from '../ui/feed-form.ts';
import { deleteFolderPage, editFolderPage } from '../ui/folder-form.ts';
import { editIncludePage } from '../ui/include-form.ts';
import type { Html } from '../ui/layout.ts';
import { editListPage, newListPage, type ListFormProps } from '../ui/list-form.ts';
import { listPage, type ListPageState } from '../ui/list-page.ts';
import { ListProblems } from '../ui/problems.ts';
import { deleteListPage, messagePage, ownListsPage } from '../ui/lists.ts';
import type { TitleForm } from '../ui/title-field.ts';
import { webUrl } from '../web-url.ts';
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

/** The pages where a person sees and changes their own lists, with what is in them. */
export function manageRoutes({
  store,
  config,
  discover,
  findProblems,
  rssCloud,
}: AppDeps): Hono<ManageEnv> {
  const { lists, usernames } = store;

  const page = (c: Context, body: Html, status: 200 | 400 | 404 | 409 | 413 | 500 = 200) => {
    setPageHeaders(c, pageCsp(config.signIn?.issuer));
    return c.html(body, status);
  };
  const ownList = (c: ManageContext) => lists.getOwned(c.var.owner, c.req.param('id') ?? '');
  const ownFeed = (c: ManageContext, list: List) =>
    lists.getFeed(list, c.req.param('feedId') ?? '');
  const ownFolder = (c: ManageContext, list: List) =>
    lists.getFolder(list, c.req.param('folderId') ?? '');
  const ownInclude = (c: ManageContext, list: List) =>
    lists.getInclude(list, c.req.param('includeId') ?? '');
  /** The folder a form names, where blank is none. */
  const chosenFolder = (list: List, id: string) =>
    id === '' ? undefined : lists.getFolder(list, id);
  const pathOf = ({ owner, slug }: List) => listPath(usernames.publicNameOf(owner), slug);
  const addressOf = (c: Context, list: List) => serverOrigin(c, config) + pathOf(list);
  /** Whether the list is published at that address, under any name its owner has held. */
  const includesItself = (c: Context, list: List, { url }: OpmlInclude) => {
    const { host, pathname } = new URL(url);
    const named = parseListPath(pathname);
    return (
      host === new URL(serverOrigin(c, config)).host &&
      named?.slug === list.slug &&
      usernames.ownerNamed(named.name) === list.owner
    );
  };
  const announceChange = (list: List) => rssCloud?.announceChange(pathOf(list));

  /** The page works without them, so a failure to learn them is only logged. */
  async function problemsIn({ subscriptions, folders, includes }: ListContents) {
    const feeds = [...subscriptions, ...folders.flatMap((folder) => folder.subscriptions)];
    const urls = [...feeds.map(({ feedUrl }) => feedUrl), ...includes.map(({ url }) => url)];
    if (findProblems === undefined || urls.length === 0) return new ListProblems([]);
    try {
      return new ListProblems(await findProblems(urls));
    } catch (error) {
      log.error('Could not ask RiverWomp which feeds are broken', error);
      return new ListProblems([]);
    }
  }

  async function showList(
    c: Context,
    list: List,
    { status = 200, ...state }: ListPageState & { status?: 200 | 400 | 409 } = {},
  ): Promise<Response> {
    const contents = lists.contentsOf(list);
    const problems = await problemsIn(contents);
    return page(
      c,
      listPage({ list, address: addressOf(c, list), contents, problems }, state),
      status,
    );
  }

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

  /** Saves the title in the form with `save`, or else shows it again with what is wrong. */
  async function submitTitle(
    c: Context,
    list: List,
    save: (title: string) => void,
    again: (form: TitleForm, status: 400 | 409) => Response | Promise<Response>,
  ): Promise<Response> {
    const title = cleanTitle(text(await c.req.parseBody(), 'title'));
    if (title === '') return again({ title, error: 'Enter a title.' }, 400);
    try {
      save(title);
    } catch (error) {
      if (!(error instanceof ConflictError || error instanceof ListFullError)) throw error;
      return again({ title, error: error.message }, 409);
    }
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  }

  /** Gives feeds or other lists to the list with `add`, and says on its page what came of it. */
  function addToList(
    c: Context,
    list: List,
    add: () => AddOutcome,
    whenFull: (message: string) => ListPageState,
  ): Response | Promise<Response> {
    try {
      const outcome = add();
      if (outcome.changed) announceChange(list);
      return c.redirect(`/lists/${list.id}?${outcomeQuery(outcome)}`, 303);
    } catch (error) {
      if (!(error instanceof ListFullError)) throw error;
      return showList(c, list, { status: 409, ...whenFull(error.message) });
    }
  }

  const addFeeds = (
    c: Context,
    list: List,
    feeds: Feed[],
    tried: { typed?: string; folderId: string },
  ) =>
    addToList(
      c,
      list,
      () => lists.addFeeds(list, feeds, chosenFolder(list, tried.folderId)),
      (addError) => ({ ...tried, addError }),
    );

  const includeList = (
    c: Context,
    list: List,
    other: OpmlInclude,
    tried: { typed: string; folderId: string },
  ) =>
    includesItself(c, list, other)
      ? showList(c, list, {
          status: 400,
          ...tried,
          addError: 'That is this list’s own address. A list cannot include itself.',
        })
      : addToList(
          c,
          list,
          () => lists.include(list, other),
          (addError) => ({ ...tried, addError }),
        );

  const routes = new Hono<ManageEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NotFoundError) {
      return page(
        c,
        messagePage('Not found', 'You have no such list, or it has no such feed or folder.'),
        404,
      );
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
  routes.get('/lists/:id', (c) => showList(c, ownList(c), { outcome: outcomeIn(c.req.query()) }));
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
  routes.get('/lists/:id/:form{find|feeds|folders|import}', (c) =>
    c.redirect(`/lists/${ownList(c).id}`),
  );

  /** Adds the feed or list behind an address, or offers a choice when there are several feeds. */
  routes.post('/lists/:id/find', async (c) => {
    const list = ownList(c);
    const form = await c.req.parseBody();
    const tried = { typed: text(form, 'address'), folderId: text(form, 'folder') };
    // Looking can take seconds, so a folder that is not there is refused first.
    chosenFolder(list, tried.folderId);
    try {
      const found = await discover(tried.typed);
      if (found.kind === 'list') return await includeList(c, list, found.include, tried);
      return found.feeds.length === 1
        ? await addFeeds(c, list, found.feeds, tried)
        : showList(c, list, { ...tried, found: found.feeds });
    } catch (error) {
      if (!(error instanceof DiscoveryError)) throw error;
      return showList(c, list, { status: 400, ...tried, addError: error.message });
    }
  });
  routes.post('/lists/:id/feeds', async (c) => {
    const list = ownList(c);
    const form = await c.req.parseBody({ all: true });
    const { feed = [] } = form;
    const chosen = [feed].flat().flatMap((value) => chosenFeed(value) ?? []);
    if (chosen.length === 0) return c.redirect(`/lists/${list.id}`, 303);
    return addFeeds(c, list, chosen, { folderId: text(form, 'folder') });
  });
  routes.post('/lists/:id/import', async (c) => {
    const list = ownList(c);
    const { file } = await c.req.parseBody();
    try {
      const opml = readOpml(file instanceof File ? await file.text() : '');
      const includes = opml.includes.filter((other) => !includesItself(c, list, other));
      return await addToList(
        c,
        list,
        () => lists.importOpml(list, { ...opml, includes }),
        (importError) => ({ importError }),
      );
    } catch (error) {
      if (!(error instanceof NotOpmlError)) throw error;
      return showList(c, list, { status: 400, importError: 'Choose an OPML file.' });
    }
  });
  routes.get('/lists/:id/feeds/:feedId/edit', (c) => {
    const list = ownList(c);
    const { folders } = lists.contentsOf(list);
    return page(c, editFeedPage({ list, folders, feed: ownFeed(c, list) }));
  });
  routes.post('/lists/:id/feeds/:feedId/edit', async (c) => {
    const list = ownList(c);
    const feed = ownFeed(c, list);
    const form = await c.req.parseBody();
    const title = cleanTitle(text(form, 'title'));
    const folderId = text(form, 'folder');
    const folder = chosenFolder(list, folderId);
    if (title === '') {
      const { folders } = lists.contentsOf(list);
      const typed = { ...feed, folderId };
      return page(c, editFeedPage({ list, folders, feed: typed, error: 'Enter a title.' }), 400);
    }
    lists.updateFeed(list, feed, title, folder);
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/lists/:id/feeds/:feedId/address', async (c) => {
    const list = ownList(c);
    const feed = ownFeed(c, list);
    const address = webUrl(text(await c.req.parseBody(), 'address'));
    if (address === undefined) {
      return page(c, messagePage('Not a web address', 'The feed keeps the address it has.'), 400);
    }
    lists.updateFeedUrl(list, feed, address);
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/lists/:id/feeds/:feedId/remove', (c) => {
    const list = ownList(c);
    lists.removeFeed(list, ownFeed(c, list));
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });

  routes.get('/lists/:id/includes/:includeId/edit', (c) => {
    const list = ownList(c);
    const include = ownInclude(c, list);
    return page(c, editIncludePage(list, include, include));
  });
  routes.post('/lists/:id/includes/:includeId/edit', (c) => {
    const list = ownList(c);
    const include = ownInclude(c, list);
    return submitTitle(
      c,
      list,
      (title) => lists.renameInclude(list, include, title),
      (form, status) => page(c, editIncludePage(list, include, form), status),
    );
  });
  routes.post('/lists/:id/includes/:includeId/remove', (c) => {
    const list = ownList(c);
    lists.removeInclude(list, ownInclude(c, list));
    announceChange(list);
    return c.redirect(`/lists/${list.id}`, 303);
  });

  routes.post('/lists/:id/folders', (c) => {
    const list = ownList(c);
    return submitTitle(
      c,
      list,
      (title) => lists.createFolder(list, title),
      (newFolder, status) => showList(c, list, { status, newFolder }),
    );
  });
  routes.get('/lists/:id/folders/:folderId/edit', (c) => {
    const list = ownList(c);
    const folder = ownFolder(c, list);
    return page(c, editFolderPage(list, folder, folder));
  });
  routes.post('/lists/:id/folders/:folderId/edit', (c) => {
    const list = ownList(c);
    const folder = ownFolder(c, list);
    return submitTitle(
      c,
      list,
      (title) => lists.renameFolder(list, folder, title),
      (form, status) => page(c, editFolderPage(list, folder, form), status),
    );
  });
  routes.get('/lists/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c);
    return page(c, deleteFolderPage(list, ownFolder(c, list)));
  });
  routes.post('/lists/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c);
    lists.deleteFolder(list, ownFolder(c, list));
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
function chosenFeed(value: unknown): Feed | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return parseSubscription(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/** Carries an outcome to the list's page, which `outcomeIn` reads. */
function outcomeQuery({ changed, filed, included, added }: AddOutcome): string {
  return `changed=${changed}&filed=${filed}&included=${included}&added=${added}`;
}

/** What the page before this one did, if it gave the list something. */
function outcomeIn(query: Record<string, string | undefined>): AddOutcome | undefined {
  const { changed, filed = '', included = '', added = '' } = query;
  if (![filed, included, added].every((count) => /^\d{1,4}$/.test(count))) return undefined;
  return {
    changed: changed === 'true',
    filed: Number(filed),
    included: Number(included),
    added: Number(added),
  };
}
