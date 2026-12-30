import { Hono } from 'hono';

import type { List } from '../db/lists.ts';
import { ListEditor } from '../list-editor.ts';
import { deleteFolderPage, editFolderPage } from '../ui/folder-form.ts';
import type { AppDeps } from './app.ts';
import { ManagePages } from './manage-pages.ts';
import { ownList, submitTitle, type ManageContext, type ManageEnv } from './manage-request.ts';

/** Makes, renames and deletes the folders in a list. */
export function manageFolderRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { lists } = deps.store;
  const editor = new ListEditor(deps);
  const pages = new ManagePages(deps);
  const ownFolder = (c: ManageContext, list: List) =>
    lists.getFolder(list, c.req.param('folderId') ?? '');
  const routes = new Hono<ManageEnv>();

  routes.post('/:id/folders', (c) => {
    const list = ownList(c, lists);
    return submitTitle(
      c,
      list,
      (title) => editor.createFolder(list, title),
      (newFolder, status) => pages.showList(c, list, { status, newFolder }),
    );
  });
  routes.get('/:id/folders/:folderId/edit', (c) => {
    const list = ownList(c, lists);
    const folder = ownFolder(c, list);
    return pages.show(c, editFolderPage(list, folder, folder));
  });
  routes.post('/:id/folders/:folderId/edit', (c) => {
    const list = ownList(c, lists);
    const folder = ownFolder(c, list);
    return submitTitle(
      c,
      list,
      (title) => editor.renameFolder(list, folder, title),
      (form, status) => pages.show(c, editFolderPage(list, folder, form), status),
    );
  });
  routes.get('/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c, lists);
    return pages.show(c, deleteFolderPage(list, ownFolder(c, list)));
  });
  routes.post('/:id/folders/:folderId/delete', (c) => {
    const list = ownList(c, lists);
    editor.deleteFolder(list, ownFolder(c, list).id);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  return routes;
}
