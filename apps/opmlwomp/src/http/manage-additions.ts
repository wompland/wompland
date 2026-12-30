import { Hono, type Context } from 'hono';

import { ListFullError, type AddOutcome, type List } from '../db/lists.ts';
import { DiscoveryError } from '../discover/discover.ts';
import { IncludesItselfError, ListEditor } from '../list-editor.ts';
import { NotOpmlError, readOpml } from '../opml/read-opml.ts';
import { parseSubscription, type Feed } from '../subscription.ts';
import { outcomeQuery } from './add-outcome.ts';
import type { AppDeps } from './app.ts';
import { ManagePages } from './manage-pages.ts';
import { chosenFolder, ownList, text, type ManageEnv } from './manage-request.ts';
import { serverOrigin } from './origin.ts';

/** Adds feeds and other lists to a list, from an address or an OPML file. */
export function manageAdditionRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { config } = deps;
  const { lists } = deps.store;
  const editor = new ListEditor(deps);
  const pages = new ManagePages(deps);
  const routes = new Hono<ManageEnv>();

  /** Adds the feed or list behind an address, or offers a choice when there are several feeds. */
  routes.post('/:id/find', async (c) => {
    const list = ownList(c, lists);
    const form = await c.req.parseBody();
    const tried = { typed: text(form, 'address'), folderId: text(form, 'folder') };
    const wanted = { address: tried.typed, folder: chosenFolder(form) };
    try {
      const added = await editor.addFrom(list, wanted, serverOrigin(c, config));
      return added.kind === 'choices'
        ? await pages.showList(c, list, { ...tried, found: added.feeds })
        : showAdded(c, list, added.outcome);
    } catch (error) {
      const { status, message } = refusalIn(error);
      return pages.showList(c, list, { status, ...tried, addError: message });
    }
  });
  routes.post('/:id/feeds', async (c) => {
    const list = ownList(c, lists);
    const form = await c.req.parseBody({ all: true });
    const { feed = [] } = form;
    const chosen = [feed].flat().flatMap((value) => chosenFeed(value) ?? []);
    if (chosen.length === 0) return c.redirect(`/lists/${list.id}`, 303);
    try {
      return showAdded(c, list, editor.addFeeds(list, chosen, chosenFolder(form)));
    } catch (error) {
      const { status, message } = refusalIn(error);
      const folderId = text(form, 'folder');
      return pages.showList(c, list, { status, folderId, addError: message });
    }
  });
  routes.post('/:id/import', async (c) => {
    const list = ownList(c, lists);
    const { file } = await c.req.parseBody();
    try {
      const opml = readOpml(file instanceof File ? await file.text() : '');
      return showAdded(c, list, editor.importOpml(list, opml, serverOrigin(c, config)));
    } catch (error) {
      if (error instanceof NotOpmlError) {
        return pages.showList(c, list, { status: 400, importError: 'Choose an OPML file.' });
      }
      const { status, message } = refusalIn(error);
      return pages.showList(c, list, { status, importError: message });
    }
  });
  return routes;
}

function showAdded(c: Context, list: List, outcome: AddOutcome): Response {
  return c.redirect(`/lists/${list.id}?${outcomeQuery(outcome)}`, 303);
}

/** Why the list took nothing. Throws an error that is no such refusal again. */
function refusalIn(error: unknown): { status: 400 | 409; message: string } {
  if (error instanceof ListFullError) return { status: 409, message: error.message };
  if (error instanceof DiscoveryError || error instanceof IncludesItselfError) {
    return { status: 400, message: error.message };
  }
  throw error;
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
