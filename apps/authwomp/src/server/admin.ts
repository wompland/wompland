import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { z } from 'zod';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import { InvalidRedirectUriError, parseRedirectUris } from '../core/client.ts';
import type { UserId } from '../core/ids.ts';
import { hashToken, randomToken } from '../core/ids.ts';
import type { ClientFormValues } from '../ui/admin.ts';
import { adminPage, clientFormPage, clientSecretPage } from '../ui/admin.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import type { CurrentSession, Sessions } from './session.ts';

type AdminEnv = { Variables: { session: CurrentSession } };

const clientFormSchema = z.object({
  name: z.string().trim().default(''),
  redirect_uris: z.string().default(''),
  kind: z.enum(['confidential', 'public']).default('confidential'),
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
        clients: store.listClients(),
        users: store.listUsers(),
      }),
    ),
  );

  routes.get('/clients/new', (c) =>
    c.html(
      clientFormPage({
        user: c.var.session.user,
        values: { name: '', redirectUris: '', kind: 'confidential' },
      }),
    ),
  );

  routes.post('/clients', async (c) => {
    const { user } = c.var.session;
    const values = await clientForm(c);
    const parsed = parseClientForm(values);
    if (typeof parsed === 'string') {
      return c.html(clientFormPage({ user, values, error: parsed }), 400);
    }
    const secret = values.kind === 'confidential' ? randomToken() : undefined;
    const client = store.createClient({
      ...parsed,
      secretHash: secret === undefined ? null : hashToken(secret),
      createdBy: user.id,
    });
    return showSecretOnce(c, user, client, secret);
  });

  routes.get('/clients/:id', (c) => {
    const client = store.getClient(c.req.param('id'));
    return c.html(
      clientFormPage({ user: c.var.session.user, client, values: formValuesOf(client) }),
    );
  });

  routes.post('/clients/:id', async (c) => {
    const client = store.getClient(c.req.param('id'));
    const values = { ...(await clientForm(c)), kind: formValuesOf(client).kind };
    const parsed = parseClientForm(values);
    if (typeof parsed === 'string') {
      return c.html(
        clientFormPage({ user: c.var.session.user, client, values, error: parsed }),
        400,
      );
    }
    store.updateClient(client.id, parsed);
    return c.redirect('/admin');
  });

  routes.post('/clients/:id/secret', (c) => {
    const client = store.getClient(c.req.param('id'));
    const secret = randomToken();
    store.setClientSecretHash(client.id, hashToken(secret));
    return showSecretOnce(c, c.var.session.user, client, secret);
  });

  routes.post('/clients/:id/delete', (c) => {
    store.deleteClient(store.getClient(c.req.param('id')).id);
    return c.redirect('/admin');
  });

  routes.post('/users/:id/admin', async (c) => {
    const { user } = c.var.session;
    const target = store.getUser(c.req.param('id') as UserId);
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
    store.setAdmin(target.id, makeAdmin);
    return c.redirect('/admin');
  });

  return routes;
}

async function clientForm(c: Context): Promise<ClientFormValues> {
  const form = clientFormSchema.parse(await c.req.parseBody());
  return { name: form.name, redirectUris: form.redirect_uris, kind: form.kind };
}

/** The client's name and redirect URIs, or what is wrong with the form. */
function parseClientForm(
  values: ClientFormValues,
): { name: string; redirectUris: string[] } | string {
  if (values.name === '' || values.name.length > 80) return 'Give the app a name.';
  try {
    return { name: values.name, redirectUris: parseRedirectUris(values.redirectUris) };
  } catch (error) {
    if (error instanceof InvalidRedirectUriError) return error.message;
    throw error;
  }
}

function formValuesOf(client: Client): ClientFormValues {
  return {
    name: client.name,
    redirectUris: client.redirectUris.join('\n'),
    kind: client.secretHash === null ? 'public' : 'confidential',
  };
}

function showSecretOnce(c: Context, user: User, client: Client, secret: string | undefined) {
  c.header('Cache-Control', 'no-store');
  return c.html(
    clientSecretPage(secret === undefined ? { user, client } : { user, client, secret }),
  );
}
