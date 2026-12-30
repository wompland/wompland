import { Hono } from 'hono';

import type { List } from '../db/lists.ts';
import { ListEditor } from '../list-editor.ts';
import { editIncludePage } from '../ui/include-form.ts';
import type { AppDeps } from './app.ts';
import { ManagePages } from './manage-pages.ts';
import { ownList, submitTitle, type ManageContext, type ManageEnv } from './manage-request.ts';

/** Renames and removes the other lists that a list includes. */
export function manageIncludeRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { lists } = deps.store;
  const editor = new ListEditor(deps);
  const pages = new ManagePages(deps);
  const ownInclude = (c: ManageContext, list: List) =>
    lists.getInclude(list, c.req.param('includeId') ?? '');
  const routes = new Hono<ManageEnv>();

  routes.get('/:id/includes/:includeId/edit', (c) => {
    const list = ownList(c, lists);
    const include = ownInclude(c, list);
    return pages.show(c, editIncludePage(list, include, include));
  });
  routes.post('/:id/includes/:includeId/edit', (c) => {
    const list = ownList(c, lists);
    const include = ownInclude(c, list);
    return submitTitle(
      c,
      list,
      (title) => editor.renameInclude(list, include, title),
      (form, status) => pages.show(c, editIncludePage(list, include, form), status),
    );
  });
  routes.post('/:id/includes/:includeId/remove', (c) => {
    const list = ownList(c, lists);
    editor.removeInclude(list, ownInclude(c, list).id);
    return c.redirect(`/lists/${list.id}`, 303);
  });
  return routes;
}
