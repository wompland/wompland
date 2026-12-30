import { Hono, type Context } from 'hono';

import { ConflictError } from '../errors.ts';
import { parseListForm, type ListDraft } from '../list-draft.ts';
import { ListEditor } from '../list-editor.ts';
import { wompsReading } from '../sharing.ts';
import { editListPage, newListPage, type ListFormProps } from '../ui/list-form.ts';
import { deleteListPage, messagePage } from '../ui/lists.ts';
import { makePrivatePage, makePublicPage } from '../ui/visibility.ts';
import { outcomeIn } from './add-outcome.ts';
import type { AppDeps } from './app.ts';
import { ManagePages } from './manage-pages.ts';
import { ownList, text, type ManageEnv } from './manage-request.ts';

/** Makes, shows, changes and deletes lists, and says who may read them. */
export function manageListRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { config } = deps;
  const { lists } = deps.store;
  const editor = new ListEditor(deps);
  const pages = new ManagePages(deps);
  const routes = new Hono<ManageEnv>();

  routes.get('/new', (c) =>
    pages.show(c, newListPage({ values: { title: '', slug: '' }, errors: {} })),
  );
  routes.post('/', (c) =>
    submitList(
      c,
      (draft) => lists.create(c.var.owner, draft),
      (form, status) => pages.show(c, newListPage(form), status),
    ),
  );
  routes.get('/:id', (c) =>
    pages.showList(c, ownList(c, lists), { outcome: outcomeIn(c.req.query()) }),
  );
  routes.get('/:id/edit', (c) => {
    const { id, title, slug } = ownList(c, lists);
    return pages.show(c, editListPage({ values: { title, slug }, errors: {} }, id));
  });
  routes.post('/:id', (c) => {
    const list = ownList(c, lists);
    const save = (draft: ListDraft) => {
      editor.update(list, draft);
      return list.id;
    };
    return submitList(c, save, (form, status) =>
      pages.show(c, editListPage(form, list.id), status),
    );
  });
  routes.get('/:id/delete', (c) => {
    const list = ownList(c, lists);
    return pages.show(c, deleteListPage(list, pages.addressOf(c, list)));
  });
  routes.post('/:id/delete', (c) => {
    editor.delete(ownList(c, lists));
    return c.redirect('/', 303);
  });

  routes.get('/:id/:visibility{private|public}', (c) => {
    const list = ownList(c, lists);
    const shown = { list, address: pages.addressOf(c, list), readers: wompsReading(list, deps) };
    const isPrivate = c.req.param('visibility') === 'private';
    return pages.show(c, isPrivate ? makePrivatePage(shown) : makePublicPage(shown));
  });
  routes.post('/:id/:visibility{private|public}', (c) => {
    const list = ownList(c, lists);
    try {
      editor.setPrivate(list, c.req.param('visibility') === 'private');
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      const advice = 'Give one of them another slug first.';
      return pages.show(c, messagePage('Nothing changed', `${error.message} ${advice}`), 409);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });
  /** Does nothing for a womp that is not in the settings, which the page does not offer. */
  routes.post('/:id/:change{share|stop-sharing}', async (c) => {
    const form = await c.req.parseBody();
    const list = ownList(c, lists);
    const womp = config.sharingWomps.find(({ url }) => url === text(form, 'womp'));
    if (womp !== undefined) {
      if (c.req.param('change') === 'share') editor.share(list, womp);
      else editor.stopSharing(list, womp);
    }
    return c.redirect(`/lists/${list.id}`, 303);
  });

  // These answer a form with the list page, so reloading its address shows the list.
  routes.get('/:id/:form{find|feeds|folders|import|share|stop-sharing}', (c) =>
    c.redirect(`/lists/${ownList(c, lists).id}`),
  );
  return routes;
}

/** Saves the form with `save`, which gives the list's id, or else shows it again with what is wrong. */
async function submitList(
  c: Context,
  save: (draft: ListDraft) => string,
  again: (form: ListFormProps, status: 400 | 409) => Response | Promise<Response>,
): Promise<Response> {
  const form = await c.req.parseBody();
  const values = { title: text(form, 'title'), slug: text(form, 'slug') };
  const parsed = parseListForm(values);
  if (parsed.kind === 'invalid') return again({ values, errors: parsed.errors }, 400);
  try {
    return c.redirect(`/lists/${save(parsed.draft)}`, 303);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    return again({ values, errors: { slug: error.message } }, 409);
  }
}
