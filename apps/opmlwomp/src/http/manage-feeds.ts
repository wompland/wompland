import { Hono } from 'hono';

import type { List } from '../db/lists.ts';
import { BlankTitleError, ListEditor } from '../list-editor.ts';
import { cleanTitle } from '../subscription.ts';
import { editFeedPage } from '../ui/feed-form.ts';
import { messagePage } from '../ui/lists.ts';
import { webUrl } from '../web-url.ts';
import type { AppDeps } from './app.ts';
import { ManagePages } from './manage-pages.ts';
import {
  chosenFolder,
  ownList,
  text,
  type ManageContext,
  type ManageEnv,
} from './manage-request.ts';

/** Changes and removes the feeds in a list. */
export function manageFeedRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { lists } = deps.store;
  const editor = new ListEditor(deps);
  const pages = new ManagePages(deps);
  const ownFeed = (c: ManageContext, list: List) =>
    lists.getFeed(list, c.req.param('feedId') ?? '');
  const routes = new Hono<ManageEnv>();

  routes.get('/:id/feeds/:feedId/edit', (c) => {
    const list = ownList(c, lists);
    const { folders } = lists.contentsOf(list);
    return pages.show(c, editFeedPage({ list, folders, feed: ownFeed(c, list) }));
  });
  routes.post('/:id/feeds/:feedId/edit', async (c) => {
    const list = ownList(c, lists);
    const feed = ownFeed(c, list);
    const form = await c.req.parseBody();
    const title = cleanTitle(text(form, 'title'));
    try {
      editor.editFeed(list, feed, { title, folder: chosenFolder(form) });
    } catch (error) {
      if (!(error instanceof BlankTitleError)) throw error;
      const { folders } = lists.contentsOf(list);
      const typed = { ...feed, folderId: text(form, 'folder') };
      return pages.show(c, editFeedPage({ list, folders, feed: typed, error: error.message }), 400);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/:id/feeds/:feedId/address', async (c) => {
    const list = ownList(c, lists);
    const feed = ownFeed(c, list);
    const address = webUrl(text(await c.req.parseBody(), 'address'));
    if (address === undefined) {
      const unchanged = messagePage('Not a web address', 'The feed keeps the address it has.');
      return pages.show(c, unchanged, 400);
    }
    editor.moveToAddress(list, feed, address);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  routes.post('/:id/feeds/:feedId/remove', (c) => {
    const list = ownList(c, lists);
    editor.removeFeed(list, ownFeed(c, list).id);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  return routes;
}
