import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import { ListFullError, type AddOutcome, type List, type ListContents } from '../db/lists.ts';
import { DiscoveryError } from '../discover/discover.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { parseListForm, type ListDraft, type ListForm } from '../list-draft.ts';
import { BlankTitleError, IncludesItselfError, ListEditor } from '../list-editor.ts';
import { NotOpmlError, readOpml } from '../opml/read-opml.ts';
import { fetchListUses, type ListUsingWomp } from '../list-uses.ts';
import type { OwnerId } from '../owner.ts';
import { wompsReading } from '../sharing.ts';
import { cleanTitle, parseSubscription, type Feed } from '../subscription.ts';
import { editFeedPage } from '../ui/feed-form.ts';
import { deleteFolderPage, editFolderPage } from '../ui/folder-form.ts';
import { editIncludePage } from '../ui/include-form.ts';
import type { Html } from '../ui/layout.ts';
import { editListPage, newListPage, type ListFormProps } from '../ui/list-form.ts';
import { listPage, type ListPageState } from '../ui/list-page.ts';
import type { ShownListUse } from '../ui/list-uses.ts';
import { ListProblems } from '../ui/problems.ts';
import { deleteListPage, messagePage, ownListsPage } from '../ui/lists.ts';
import type { TitleForm } from '../ui/title-field.ts';
import { makePrivatePage, makePublicPage } from '../ui/visibility.ts';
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
export function manageRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { store, config, findProblems, signIn } = deps;
  const { lists } = store;
  const editor = new ListEditor(deps);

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
  const chosenFolder = (form: Record<string, unknown>) => {
    const id = text(form, 'folder');
    return id === '' ? undefined : { id };
  };
  const addressOf = (c: Context, list: List) => serverOrigin(c, config) + editor.pathOf(list);

  /** With a sign-in server that knows no womps, this one works as if it were alone. */
  const isAlone = () => signIn?.connectsWomps === false;

  /** Asking about the feeds of a list tells RiverWomp what is in it. */
  const riverWompMayRead = (list: List) =>
    !isAlone() &&
    (!list.isPrivate || wompsReading(list, deps).some(({ url }) => url === config.riverWompOrigin));

  /** The page works without them, so a failure to learn them is only logged. */
  async function problemsIn(list: List, { subscriptions, folders, includes }: ListContents) {
    const feeds = [...subscriptions, ...folders.flatMap((folder) => folder.subscriptions)];
    const urls = [...feeds.map(({ feedUrl }) => feedUrl), ...includes.map(({ url }) => url)];
    if (findProblems === undefined || urls.length === 0 || !riverWompMayRead(list)) {
      return new ListProblems([]);
    }
    try {
      return new ListProblems(await findProblems(urls));
    } catch (error) {
      log.error('Could not ask RiverWomp which feeds are broken', error);
      return new ListProblems([]);
    }
  }

  /** Where the person uses the list in other womps. The page works without the ones that do not say. */
  async function usesOf(c: Context, list: List): Promise<ShownListUse[]> {
    const grant = await signIn?.signInGrant(c);
    if (signIn === undefined || grant === undefined) return [];
    const usesIn = async ({ name, url, scope }: ListUsingWomp): Promise<ShownListUse[]> => {
      try {
        const fetchFromWomp = signIn.destination(url).forPerson(grant, scope);
        const uses = await fetchListUses(fetchFromWomp, config.userAgent);
        return uses
          .filter(({ list: used }) =>
            'id' in used
              ? used.id === list.id
              : editor.isAt(list, used.url, serverOrigin(c, config)),
          )
          .map((use) => ({ ...use, womp: name }));
      } catch (error) {
        log.error(`Could not ask ${name} whether it uses a list`, error);
        return [];
      }
    };
    return (await Promise.all(config.listUsingWomps.map(usesIn))).flat();
  }

  async function showList(
    c: Context,
    list: List,
    { status = 200, ...state }: ListPageState & { status?: 200 | 400 | 409 } = {},
  ): Promise<Response> {
    const contents = lists.contentsOf(list);
    const [problems, uses] = await Promise.all([problemsIn(list, contents), usesOf(c, list)]);
    return page(
      c,
      listPage(
        {
          list,
          address: addressOf(c, list),
          contents,
          problems,
          uses,
          womps: isAlone() ? [] : config.sharingWomps,
          readers: wompsReading(list, deps),
        },
        state,
      ),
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
    try {
      save(title);
    } catch (error) {
      if (error instanceof BlankTitleError) return again({ title, error: error.message }, 400);
      if (!(error instanceof ConflictError || error instanceof ListFullError)) throw error;
      return again({ title, error: error.message }, 409);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  }

  const showAdded = (c: Context, list: List, outcome: AddOutcome) =>
    c.redirect(`/lists/${list.id}?${outcomeQuery(outcome)}`, 303);

  /** Shows the list again with why nothing was added to it. */
  function showNotAdded(
    c: Context,
    list: List,
    error: unknown,
    stateFor: (message: string) => ListPageState,
  ): Promise<Response> {
    const isFull = error instanceof ListFullError;
    if (!(isFull || error instanceof DiscoveryError || error instanceof IncludesItselfError)) {
      throw error;
    }
    return showList(c, list, { status: isFull ? 409 : 400, ...stateFor(error.message) });
  }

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
      editor.update(list, draft);
      return list.id;
    };
    return submitList(c, save, (form) => editListPage(form, list.id));
  });
  routes.get('/lists/:id/delete', (c) => {
    const list = ownList(c);
    return page(c, deleteListPage(list, addressOf(c, list)));
  });
  routes.post('/lists/:id/delete', (c) => {
    editor.delete(ownList(c));
    return c.redirect('/', 303);
  });
  routes.get('/lists/:id/:visibility{private|public}', (c) => {
    const list = ownList(c);
    const shown = { list, address: addressOf(c, list), readers: wompsReading(list, deps) };
    const isPrivate = c.req.param('visibility') === 'private';
    return page(c, isPrivate ? makePrivatePage(shown) : makePublicPage(shown));
  });
  routes.post('/lists/:id/:visibility{private|public}', (c) => {
    const list = ownList(c);
    try {
      editor.setPrivate(list, c.req.param('visibility') === 'private');
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      const advice = 'Give one of them another slug first.';
      return page(c, messagePage('Nothing changed', `${error.message} ${advice}`), 409);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });
  /** Does nothing for a womp that is not in the settings, which the page does not offer. */
  routes.post('/lists/:id/:change{share|stop-sharing}', async (c) => {
    const form = await c.req.parseBody();
    const list = ownList(c);
    const womp = config.sharingWomps.find(({ url }) => url === text(form, 'womp'));
    if (womp !== undefined) {
      if (c.req.param('change') === 'share') editor.share(list, womp);
      else editor.stopSharing(list, womp);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });

  // These answer a form with the list page, so reloading its address shows the list.
  routes.get('/lists/:id/:form{find|feeds|folders|import|share|stop-sharing}', (c) =>
    c.redirect(`/lists/${ownList(c).id}`),
  );

  /** Adds the feed or list behind an address, or offers a choice when there are several feeds. */
  routes.post('/lists/:id/find', async (c) => {
    const list = ownList(c);
    const form = await c.req.parseBody();
    const tried = { typed: text(form, 'address'), folderId: text(form, 'folder') };
    const wanted = { address: tried.typed, folder: chosenFolder(form) };
    try {
      const added = await editor.addFrom(list, wanted, serverOrigin(c, config));
      return added.kind === 'choices'
        ? await showList(c, list, { ...tried, found: added.feeds })
        : showAdded(c, list, added.outcome);
    } catch (error) {
      return showNotAdded(c, list, error, (addError) => ({ ...tried, addError }));
    }
  });
  routes.post('/lists/:id/feeds', async (c) => {
    const list = ownList(c);
    const form = await c.req.parseBody({ all: true });
    const { feed = [] } = form;
    const chosen = [feed].flat().flatMap((value) => chosenFeed(value) ?? []);
    if (chosen.length === 0) return c.redirect(`/lists/${list.id}`, 303);
    try {
      return showAdded(c, list, editor.addFeeds(list, chosen, chosenFolder(form)));
    } catch (error) {
      const folderId = text(form, 'folder');
      return showNotAdded(c, list, error, (addError) => ({ folderId, addError }));
    }
  });
  routes.post('/lists/:id/import', async (c) => {
    const list = ownList(c);
    const { file } = await c.req.parseBody();
    try {
      const opml = readOpml(file instanceof File ? await file.text() : '');
      return showAdded(c, list, editor.importOpml(list, opml, serverOrigin(c, config)));
    } catch (error) {
      if (error instanceof NotOpmlError) {
        return showList(c, list, { status: 400, importError: 'Choose an OPML file.' });
      }
      return showNotAdded(c, list, error, (importError) => ({ importError }));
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
    try {
      editor.editFeed(list, feed, { title, folder: chosenFolder(form) });
    } catch (error) {
      if (!(error instanceof BlankTitleError)) throw error;
      const { folders } = lists.contentsOf(list);
      const typed = { ...feed, folderId: text(form, 'folder') };
      return page(c, editFeedPage({ list, folders, feed: typed, error: error.message }), 400);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/lists/:id/feeds/:feedId/address', async (c) => {
    const list = ownList(c);
    const feed = ownFeed(c, list);
    const address = webUrl(text(await c.req.parseBody(), 'address'));
    if (address === undefined) {
      return page(c, messagePage('Not a web address', 'The feed keeps the address it has.'), 400);
    }
    editor.moveToAddress(list, feed, address);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/lists/:id/feeds/:feedId/remove', (c) => {
    const list = ownList(c);
    editor.removeFeed(list, ownFeed(c, list).id);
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
      (title) => editor.renameInclude(list, include, title),
      (form, status) => page(c, editIncludePage(list, include, form), status),
    );
  });
  routes.post('/lists/:id/includes/:includeId/remove', (c) => {
    const list = ownList(c);
    editor.removeInclude(list, ownInclude(c, list).id);
    return c.redirect(`/lists/${list.id}`, 303);
  });

  routes.post('/lists/:id/folders', (c) => {
    const list = ownList(c);
    return submitTitle(
      c,
      list,
      (title) => editor.createFolder(list, title),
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
      (title) => editor.renameFolder(list, folder, title),
      (form, status) => page(c, editFolderPage(list, folder, form), status),
    );
  });
  routes.get('/lists/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c);
    return page(c, deleteFolderPage(list, ownFolder(c, list)));
  });
  routes.post('/lists/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c);
    editor.deleteFolder(list, ownFolder(c, list).id);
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
