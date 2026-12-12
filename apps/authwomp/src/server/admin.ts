import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { z } from 'zod';
import type { AppAccess } from '../core/access.ts';
import { GROUP_NAME_MAX, parseGroupName } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import {
  InvalidAppUrlError,
  InvalidRedirectUriError,
  parseAppUrl,
  parseRedirectUris,
} from '../core/client.ts';
import type { GroupId, UserId } from '../core/ids.ts';
import { hashToken, randomToken } from '../core/ids.ts';
import type { ClientFormValues } from '../ui/admin.ts';
import { adminPage, clientFormPage, clientSecretPage } from '../ui/admin.ts';
import { groupPage, userGroupsPage } from '../ui/groups.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import type { CurrentSession, Sessions } from './session.ts';
import type { ClientSettings } from './store/clients.ts';
import type { Store } from './store/store.ts';

type AdminEnv = { Variables: { session: CurrentSession } };

/** Checkboxes named alike arrive as nothing, one string or a list. */
const groupIdsField = z
  .union([z.string(), z.array(z.string())])
  .default([])
  .transform((value) => (typeof value === 'string' ? [value] : value));

const clientFormSchema = z.object({
  name: z.string().trim().default(''),
  redirect_uris: z.string().default(''),
  kind: z.enum(['confidential', 'public']).default('confidential'),
  access: z.enum(['everyone', 'groups']).default('groups'),
  groups: groupIdsField,
  home_url: z.string().trim().default(''),
  logo_url: z.string().trim().default(''),
});

/** Apps and people, for admins only. */
export function adminRoutes(deps: AppDeps, sessions: Sessions): Hono<AdminEnv> {
  const { store } = deps;
  const routes = new Hono<AdminEnv>();
  routes.use(csrf({ origin: new URL(deps.issuer).origin }));
  routes.use(async (c, next) => {
    const session = sessions.current(c);
    if (session === undefined) {
      return c.redirect(`/login?return_to=${encodeURIComponent('/admin')}`);
    }
    if (!session.user.isAdmin) {
      return c.html(
        messagePage({
          title: 'Admins only',
          user: session.user,
          message: 'Ask an admin to give you admin rights.',
        }),
        403,
      );
    }
    c.set('session', session);
    await next();
  });

  routes.get('/', (c) =>
    c.html(
      adminPage({
        user: c.var.session.user,
        clients: store.clients.list(),
        users: store.accounts.list(),
        groups: store.groups.list(),
        groupIdsByUser: store.groups.idsByUser(),
      }),
    ),
  );

  routes.get('/clients/new', (c) =>
    c.html(
      clientFormPage({
        user: c.var.session.user,
        groups: store.groups.list(),
        values: {
          name: '',
          redirectUris: '',
          kind: 'confidential',
          access: { kind: 'groups', groupIds: [] },
          homeUrl: '',
          logoUrl: '',
        },
      }),
    ),
  );

  routes.post('/clients', async (c) => {
    const { user } = c.var.session;
    const values = await clientForm(c, store);
    const parsed = parseClientForm(values);
    if (typeof parsed === 'string') {
      return c.html(
        clientFormPage({ user, groups: store.groups.list(), values, error: parsed }),
        400,
      );
    }
    const secret = values.kind === 'confidential' ? randomToken() : undefined;
    const client = store.clients.create({
      ...parsed,
      secretHash: secret === undefined ? null : hashToken(secret),
      createdBy: user.id,
    });
    return showSecretOnce(c, user, client, secret);
  });

  routes.get('/clients/:id', (c) => {
    const client = store.clients.get(c.req.param('id'));
    return c.html(
      clientFormPage({
        user: c.var.session.user,
        client,
        groups: store.groups.list(),
        values: formValuesOf(client),
      }),
    );
  });

  routes.post('/clients/:id', async (c) => {
    const client = store.clients.get(c.req.param('id'));
    const values = { ...(await clientForm(c, store)), kind: formValuesOf(client).kind };
    const parsed = parseClientForm(values);
    if (typeof parsed === 'string') {
      return c.html(
        clientFormPage({
          user: c.var.session.user,
          client,
          groups: store.groups.list(),
          values,
          error: parsed,
        }),
        400,
      );
    }
    store.clients.update(client.id, parsed);
    return c.redirect('/admin');
  });

  routes.post('/clients/:id/secret', (c) => {
    const client = store.clients.get(c.req.param('id'));
    const secret = randomToken();
    store.clients.setSecretHash(client.id, hashToken(secret));
    return showSecretOnce(c, c.var.session.user, client, secret);
  });

  routes.post('/clients/:id/delete', (c) => {
    store.clients.delete(store.clients.get(c.req.param('id')).id);
    return c.redirect('/admin');
  });

  routes.post('/groups', async (c) => {
    const name = await groupName(c, store);
    if (name instanceof Response) return name;
    store.groups.create(name);
    return c.redirect('/admin');
  });

  routes.get('/groups/:id', (c) =>
    c.html(groupPage({ user: c.var.session.user, group: store.groups.get(c.req.param('id')) })),
  );

  routes.post('/groups/:id', async (c) => {
    const group = store.groups.get(c.req.param('id'));
    const name = await groupName(c, store, group.id);
    if (name instanceof Response) return name;
    store.groups.rename(group.id, name);
    return c.redirect('/admin');
  });

  routes.post('/groups/:id/default', (c) => {
    store.groups.setDefault(store.groups.get(c.req.param('id')).id);
    return c.redirect('/admin');
  });

  routes.post('/groups/:id/delete', (c) => {
    const group = store.groups.get(c.req.param('id'));
    if (group.isDefault) {
      return groupProblem(
        c,
        group.id,
        'Make another group the default before you delete this one.',
      );
    }
    store.groups.delete(group.id);
    return c.redirect('/admin');
  });

  routes.get('/users/:id', (c) => {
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

  routes.post('/users/:id/groups', async (c) => {
    const person = store.accounts.get(c.req.param('id') as UserId);
    const form = z.object({ groups: groupIdsField }).parse(await c.req.parseBody({ all: true }));
    store.groups.setFor(person.id, knownGroups(store, form.groups));
    return c.redirect('/admin');
  });

  routes.post('/users/:id/admin', async (c) => {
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

/** The group name in the form, or a page that says what is wrong with it. `renaming` may keep its own name. */
async function groupName(
  c: Context<AdminEnv>,
  store: Store,
  renaming?: GroupId,
): Promise<string | Response> {
  const form = z.object({ name: z.string().default('') }).parse(await c.req.parseBody());
  const name = parseGroupName(form.name);
  if (name === undefined) {
    return groupProblem(c, renaming, `Group names need 1 to ${GROUP_NAME_MAX} characters.`);
  }
  const holder = store.groups.findByName(name);
  if (holder !== undefined && holder.id !== renaming) {
    return groupProblem(c, renaming, `There is already a group named ${holder.name}.`);
  }
  return name;
}

function groupProblem(c: Context<AdminEnv>, group: GroupId | undefined, message: string) {
  const next =
    group === undefined
      ? { href: '/admin', label: 'Back to admin' }
      : { href: `/admin/groups/${group}`, label: 'Back to the group' };
  return c.html(
    messagePage({ title: 'Nothing changed', user: c.var.session.user, message, next }),
    400,
  );
}

/** Drops ids of groups that were deleted while the form was open. */
function knownGroups(store: Store, ids: string[]): GroupId[] {
  return store.groups
    .list()
    .map((group) => group.id)
    .filter((id) => ids.includes(id));
}

async function clientForm(c: Context, store: Store): Promise<ClientFormValues> {
  const form = clientFormSchema.parse(await c.req.parseBody({ all: true }));
  const access: AppAccess =
    form.access === 'everyone'
      ? { kind: 'everyone' }
      : { kind: 'groups', groupIds: knownGroups(store, form.groups) };
  return {
    name: form.name,
    redirectUris: form.redirect_uris,
    kind: form.kind,
    access,
    homeUrl: form.home_url,
    logoUrl: form.logo_url,
  };
}

/** The app's settings, or what is wrong with the form. */
function parseClientForm(values: ClientFormValues): ClientSettings | string {
  if (values.name === '' || values.name.length > 80) return 'Give the app a name.';
  try {
    return {
      name: values.name,
      redirectUris: parseRedirectUris(values.redirectUris),
      access: values.access,
      homeUrl: parseAppUrl('App URL', values.homeUrl),
      logoUrl: parseAppUrl('Logo URL', values.logoUrl),
    };
  } catch (error) {
    if (error instanceof InvalidRedirectUriError || error instanceof InvalidAppUrlError) {
      return error.message;
    }
    throw error;
  }
}

function formValuesOf(client: Client): ClientFormValues {
  return {
    name: client.name,
    redirectUris: client.redirectUris.join('\n'),
    kind: client.secretHash === null ? 'public' : 'confidential',
    access: client.access,
    homeUrl: client.homeUrl ?? '',
    logoUrl: client.logoUrl ?? '',
  };
}

function showSecretOnce(c: Context, user: User, client: Client, secret: string | undefined) {
  c.header('Cache-Control', 'no-store');
  return c.html(
    clientSecretPage(secret === undefined ? { user, client } : { user, client, secret }),
  );
}
