import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { GROUP_NAME_MAX, parseGroupName } from '../core/access.ts';
import type { GroupId } from '../core/ids.ts';
import { groupPage } from '../ui/groups.ts';
import { messagePage } from '../ui/layout.ts';
import type { AdminEnv } from './admin-form.ts';
import type { Store } from './store/store.ts';

/** A change to a group that cannot be made. The message says why. */
class GroupProblem extends Error {}

export function adminGroupRoutes(store: Store): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();
  routes.onError((error, c) => {
    if (!(error instanceof GroupProblem)) throw error;
    return nothingChanged(c, error.message);
  });

  routes.post('/', async (c) => {
    store.groups.create(await freeGroupName(c, store));
    return c.redirect('/admin');
  });

  routes.get('/:id', (c) =>
    c.html(groupPage({ user: c.var.session.user, group: store.groups.get(c.req.param('id')) })),
  );

  routes.post('/:id', async (c) => {
    const group = store.groups.get(c.req.param('id'));
    store.groups.rename(group.id, await freeGroupName(c, store, group.id));
    return c.redirect('/admin');
  });

  routes.post('/:id/default', (c) => {
    store.groups.setDefault(store.groups.get(c.req.param('id')).id);
    return c.redirect('/admin');
  });

  routes.post('/:id/delete', (c) => {
    const group = store.groups.get(c.req.param('id'));
    if (group.isDefault) {
      throw new GroupProblem('Make another group the default before you delete this one.');
    }
    store.groups.delete(group.id);
    return c.redirect('/admin');
  });

  return routes;
}

/** The name in the form, which no other group has. The group `renaming` may keep its own. */
async function freeGroupName(
  c: Context<AdminEnv>,
  store: Store,
  renaming?: GroupId,
): Promise<string> {
  const form = z.object({ name: z.string().default('') }).parse(await c.req.parseBody());
  const name = parseGroupName(form.name);
  if (name === undefined) {
    throw new GroupProblem(`Group names need 1 to ${GROUP_NAME_MAX} characters.`);
  }
  const holder = store.groups.findByName(name);
  if (holder !== undefined && holder.id !== renaming) {
    throw new GroupProblem(`There is already a group named ${holder.name}.`);
  }
  return name;
}

function nothingChanged(c: Context<AdminEnv>, message: string): Response | Promise<Response> {
  const group = c.req.param('id');
  const next =
    group === undefined
      ? { href: '/admin', label: 'Back to admin' }
      : { href: `/admin/groups/${group}`, label: 'Back to the group' };
  return c.html(
    messagePage({ title: 'Nothing changed', user: c.var.session.user, message, next }),
    400,
  );
}
