import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { UserId } from '../core/ids.ts';
import { userGroupsPage } from '../ui/groups.ts';
import { messagePage } from '../ui/layout.ts';
import { deletePersonPage } from '../ui/people.ts';
import type { AdminEnv } from './admin-form.ts';
import { checkboxValues, knownGroups } from './admin-form.ts';
import type { Store } from './store/store.ts';

export function adminPeopleRoutes(store: Store): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();

  routes.get('/:id', (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    return c.html(
      userGroupsPage({
        user: c.var.session.user,
        person,
        groups: store.groups.list(),
        memberOf: store.groups.idsOf(person.id),
      }),
    );
  });

  routes.post('/:id/groups', async (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    const form = z.object({ groups: checkboxValues }).parse(await c.req.parseBody({ all: true }));
    store.groups.setFor(person.id, knownGroups(store, form.groups));
    return c.redirect('/admin');
  });

  routes.get('/:id/delete', (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    return c.html(deletePersonPage({ user: c.var.session.user, person }));
  });

  routes.post('/:id/delete', (c) => {
    const { user } = c.var.session;
    const person = store.accounts.get(c.req.param('id') as UserId);
    if (person.id === user.id) return ownAccountRefused(c, 'delete');
    store.deleteAccount(person.id, user.id);
    return c.redirect('/admin');
  });

  routes.post('/:id/block', (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    if (person.id === c.var.session.user.id) return ownAccountRefused(c, 'block');
    store.blockAccount(person.id);
    return c.redirect(`/admin/users/${person.id}`);
  });

  routes.post('/:id/unblock', (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    store.accounts.unblock(person.id);
    return c.redirect(`/admin/users/${person.id}`);
  });

  routes.post('/:id/admin', async (c) => {
    const { user } = c.var.session;
    const target = store.accounts.get(c.req.param('id') as UserId);
    const makeAdmin = (await c.req.parseBody())['admin'] === 'on';
    if (target.id === user.id && !makeAdmin) {
      return c.html(
        messagePage({
          title: 'You are still an admin',
          user,
          message: 'You cannot remove your own admin rights. Ask another admin to do it.',
          next: { href: '/admin', label: 'Back to admin' },
        }),
        400,
      );
    }
    store.accounts.setAdmin(target.id, makeAdmin);
    return c.redirect('/admin');
  });

  return routes;
}

/**
 * An admin may not delete or block their own account. The admin acting is
 * then always left, so this also keeps the last admin from being removed.
 */
function ownAccountRefused(c: Context<AdminEnv>, action: 'delete' | 'block') {
  return c.html(
    messagePage({
      title: `You cannot ${action} your own account`,
      user: c.var.session.user,
      message: `Ask another admin to ${action} it. This way there is always an admin who can sign in.`,
      next: { href: '/admin', label: 'Back to admin' },
    }),
    400,
  );
}
