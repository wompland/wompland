import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { installedApis } from '../core/client-changes.ts';
import type { Client, ClientApi } from '../core/client.ts';
import { InvalidClientError, parseAppUrl, parseOrigin, parseRedirectUris } from '../core/client.ts';
import { DESTINATION_NAMES, isWompScope } from '../core/destinations.ts';
import { hashToken, randomToken } from '../core/ids.ts';
import type { ClientFormProps, ClientFormValues } from '../ui/admin.ts';
import { clientFormPage, clientSecretPage } from '../ui/admin.ts';
import { adminPathOf } from '../ui/client-path.ts';
import type { AdminEnv } from './admin-form.ts';
import {
  accessFields,
  assertNameIsFree,
  checkboxValues,
  parseAccess,
  parseClientName,
  partOfWompLandField,
} from './admin-form.ts';
import type { ClientSettings } from './store/clients.ts';
import type { AppDeps } from './app.ts';
import type { Store } from './store/store.ts';

/** An admin types everything but how the app proves itself. */
type TypedSettings = Omit<ClientSettings, 'authentication'>;

const clientFormSchema = z.object({
  name: z.string().trim().default(''),
  redirect_uris: z.string().default(''),
  kind: z.enum(['confidential', 'public']).default('confidential'),
  ...accessFields,
  home_url: z.string().trim().default(''),
  logo_url: z.string().trim().default(''),
  api: z.enum(['', ...DESTINATION_NAMES]).default(''),
  api_address: z.string().trim().default(''),
  scopes: checkboxValues,
  may_connect: z.literal('on').optional(),
  ...partOfWompLandField,
});

const NEW_CLIENT: ClientFormValues = {
  name: '',
  redirectUris: '',
  kind: 'confidential',
  access: { kind: 'groups', groupIds: [] },
  homeUrl: '',
  logoUrl: '',
  api: '',
  apiAddress: '',
  mayAskFor: [],
  mayConnect: false,
  isPartOfWompLand: false,
};

type ClientFormDeps = Pick<AppDeps, 'store' | 'issuer'>;

export function adminClientRoutes(deps: ClientFormDeps): Hono<AdminEnv> {
  const { store } = deps;
  const routes = new Hono<AdminEnv>();

  routes.get('/new/form', (c) =>
    c.html(
      clientFormPage({
        user: c.var.session.user,
        ...choicesIn(store),
        values: NEW_CLIENT,
      }),
    ),
  );

  routes.post('/', async (c) => {
    const { user } = c.var.session;
    const values = await clientForm(c, store);
    const form = { user, ...choicesIn(store), values };
    return saveOrShowAgain(c, deps, form, (settings) => {
      const secret = values.kind === 'confidential' ? randomToken() : undefined;
      const client = store.clients.create({
        ...settings,
        authentication:
          secret === undefined ? { kind: 'public' } : { kind: 'secret', hash: hashToken(secret) },
        createdBy: user.id,
      });
      return showSecretOnce(c, client, secret);
    });
  });

  routes.get('/:id', (c) => {
    const client = store.clients.get(c.req.param('id'));
    return c.html(
      clientFormPage({
        user: c.var.session.user,
        client,
        ...choicesIn(store),
        values: formValuesOf(client),
      }),
    );
  });

  routes.post('/:id', async (c) => {
    const { user } = c.var.session;
    const typed = await clientForm(c, store);
    // Read once the form is here, because another admin may have changed the app meanwhile.
    const client = store.clients.get(c.req.param('id'));
    if (store.clientDocuments.find(client.id) !== undefined) return c.redirect(adminPathOf(client));
    const values = { ...typed, kind: formValuesOf(client).kind };
    const form = { user, client, ...choicesIn(store), values };
    return saveOrShowAgain(c, deps, form, (settings) => {
      store.clients.update(client.id, { ...settings, authentication: client.authentication });
      return c.redirect('/admin');
    });
  });

  routes.post('/:id/secret', (c) => {
    const client = store.clients.get(c.req.param('id'));
    const secret = randomToken();
    const authentication = { kind: 'secret', hash: hashToken(secret) } as const;
    store.clients.update(client.id, { ...client, authentication });
    return showSecretOnce(c, client, secret);
  });

  routes.post('/:id/delete', (c) => {
    store.clients.delete(store.clients.get(c.req.param('id')).id);
    return c.redirect('/admin');
  });

  return routes;
}

/** What an admin can choose from on the form. */
function choicesIn(store: Store): Pick<ClientFormProps, 'groups' | 'installed'> {
  return { groups: store.groups.list(), installed: installedApis(store.clients.list()) };
}

/** Saves what the form holds, or shows the form again with what is wrong with it. */
function saveOrShowAgain(
  c: Context<AdminEnv>,
  { store, issuer }: ClientFormDeps,
  form: ClientFormProps,
  save: (settings: TypedSettings) => Response | Promise<Response>,
): Response | Promise<Response> {
  let settings: TypedSettings;
  try {
    settings = parseClientForm(form.values);
    assertNameIsFree(store, settings.name, form.client);
    if (settings.api?.address === issuer) {
      throw new InvalidClientError('AuthWomp itself has this API address.');
    }
    assertApiAddressIsFree(store, settings.api, form.client);
  } catch (error) {
    if (!(error instanceof InvalidClientError)) throw error;
    return c.html(clientFormPage({ ...form, error: error.message }), 400);
  }
  return save(settings);
}

async function clientForm(c: Context, store: Store): Promise<ClientFormValues> {
  const form = clientFormSchema.parse(await c.req.parseBody({ all: true }));
  return {
    name: form.name,
    redirectUris: form.redirect_uris,
    kind: form.kind,
    access: parseAccess(store, form),
    homeUrl: form.home_url,
    logoUrl: form.logo_url,
    api: form.api,
    apiAddress: form.api_address,
    mayAskFor: form.scopes.filter(isWompScope),
    mayConnect: form.may_connect === 'on',
    isPartOfWompLand: form.part_of_wompland === 'on',
  };
}

/** The app's settings. Throws an InvalidClientError that says what is wrong with the form. */
function parseClientForm(values: ClientFormValues): TypedSettings {
  if (values.kind === 'public' && (values.mayAskFor.length > 0 || values.mayConnect)) {
    throw new InvalidClientError('Only a confidential app can ask other womps for anything.');
  }
  return {
    name: parseClientName(values.name),
    redirectUris: parseRedirectUris(values.redirectUris),
    access: values.access,
    homeUrl: parseAppUrl('App URL', values.homeUrl),
    logoUrl: parseAppUrl('Logo URL', values.logoUrl),
    api: parseApi(values),
    mayAskFor: values.mayAskFor,
    mayConnect: values.mayConnect,
    isPartOfWompLand: values.isPartOfWompLand,
  };
}

function parseApi({ api, apiAddress }: ClientFormValues): ClientApi | undefined {
  if (api !== '') return { destination: api, address: parseOrigin('API address', apiAddress) };
  if (apiAddress === '') return undefined;
  throw new InvalidClientError('Choose which API is at the API address.');
}

/** A token names its destination by address alone, so no two apps can have the same one. */
function assertApiAddressIsFree(
  store: Store,
  api: ClientApi | undefined,
  client: Client | undefined,
): void {
  const holder = api === undefined ? undefined : store.clients.findByApiAddress(api.address);
  if (holder !== undefined && holder.id !== client?.id) {
    throw new InvalidClientError(`${holder.name} already has this API address.`);
  }
}

function formValuesOf(client: Client): ClientFormValues {
  return {
    name: client.name,
    redirectUris: client.redirectUris.join('\n'),
    kind: client.authentication.kind === 'public' ? 'public' : 'confidential',
    access: client.access,
    homeUrl: client.homeUrl ?? '',
    logoUrl: client.logoUrl ?? '',
    api: client.api?.destination ?? '',
    apiAddress: client.api?.address ?? '',
    mayAskFor: client.mayAskFor,
    mayConnect: client.mayConnect,
    isPartOfWompLand: client.isPartOfWompLand,
  };
}

function showSecretOnce(c: Context<AdminEnv>, client: Client, secret: string | undefined) {
  const { user } = c.var.session;
  c.header('Cache-Control', 'no-store');
  return c.html(
    clientSecretPage(secret === undefined ? { user, client } : { user, client, secret }),
  );
}
