import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { approve, takeAway } from '../core/client-changes.ts';
import type { Authentication } from '../core/client-authentication.ts';
import type { StoredDocument } from '../core/client-document.ts';
import type { Client } from '../core/client.ts';
import { InvalidClientError, parseOrigin } from '../core/client.ts';
import type { ClientId } from '../core/ids.ts';
import { hashToken, randomToken } from '../core/ids.ts';
import { clientSecretPage } from '../ui/admin.ts';
import type { AddAppValues } from '../ui/client-documents.ts';
import { addAppPage, appPage } from '../ui/client-documents.ts';
import { adminPathOf } from '../ui/client-path.ts';
import { messagePage } from '../ui/layout.ts';
import type { AdminEnv } from './admin-form.ts';
import {
  accessFields,
  assertNameIsFree,
  parseAccess,
  parseClientName,
  partOfWompLandField,
} from './admin-form.ts';
import type { AppDeps } from './app.ts';
import type { Store } from './store/store.ts';

const addressField = z.object({ address: z.string().trim().default('') });
const accessForm = z.object(accessFields);
const addForm = accessForm.extend({ name: z.string().trim().default(''), ...addressField.shape });
/** What an admin decides about an app, and its document cannot ask for. */
const ownSettingsForm = accessForm.extend(partOfWompLandField);
const approveForm = z.object({ changes: z.string() });
const takeAwayForm = z.object({ item: z.string() });

const NEW_APP: AddAppValues = {
  name: '',
  address: '',
  access: { kind: 'groups', groupIds: [] },
};

/** The apps that say in a document what they are and ask for. An admin adds them by address. */
export function adminClientDocumentRoutes({ store, clientDocuments }: AppDeps): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();

  routes.get('/new', (c) => {
    const { user } = c.var.session;
    return c.html(addAppPage({ user, groups: store.groups.list(), values: NEW_APP }));
  });

  routes.post('/by-address', async (c) => {
    const { user } = c.var.session;
    const form = addForm.parse(await c.req.parseBody({ all: true }));
    const values = { name: form.name, address: form.address, access: parseAccess(store, form) };
    try {
      const name = parseClientName(form.name);
      const address = parseOrigin('Address', form.address);
      const ownId = await clientDocuments.ownIdAt(address);
      // Nothing is awaited from here on, so that two requests cannot both find something free.
      assertNameIsFree(store, name);
      assertAddressIsFree(store, address);
      const draft = {
        name,
        redirectUris: [],
        access: values.access,
        mayAskFor: [],
        mayConnect: false,
        isPartOfWompLand: false,
        createdBy: user.id,
      };
      if (ownId !== undefined) {
        assertIdIsFree(store, ownId);
        const authentication: Authentication = { kind: 'keys', keys: [] };
        const client = store.clients.create({ ...draft, id: ownId, authentication });
        store.clientDocuments.setAddress(client.id, address);
        return c.redirect(adminPathOf(client));
      }
      const secret = randomToken();
      const authentication = { kind: 'secret', hash: hashToken(secret) } as const;
      const client = store.clients.create({ ...draft, authentication });
      store.clientDocuments.setAddress(client.id, address);
      c.header('Cache-Control', 'no-store');
      return c.html(clientSecretPage({ user, client, secret }));
    } catch (error) {
      if (!(error instanceof InvalidClientError)) throw error;
      const page = { user, groups: store.groups.list(), values, error: error.message };
      return c.html(addAppPage(page), 400);
    }
  });

  routes.get('/:id', async (c, next) => {
    const stored = store.clientDocuments.find(c.req.param('id'));
    if (stored === undefined) return next();
    return c.html(await freshPage(c, stored));
  });

  /** The form where an admin types the settings is only for apps without an address. */
  routes.post('/:id', async (c, next) => {
    const stored = store.clientDocuments.find(c.req.param('id'));
    return stored === undefined ? next() : c.redirect(pathOf(stored));
  });

  routes.post('/:id/address', async (c) => {
    const client = store.clients.get(c.req.param('id'));
    const path = adminPathOf(client);
    const { address } = addressField.parse(await c.req.parseBody());
    try {
      setAddress(store, client, address);
      return c.redirect(path);
    } catch (error) {
      if (!(error instanceof InvalidClientError)) throw error;
      return c.html(
        messagePage({
          title: 'That address cannot be used',
          user: c.var.session.user,
          message: error.message,
          next: { href: path, label: `Back to ${client.name}` },
        }),
        400,
      );
    }
  });

  routes.post('/:id/access', async (c) => {
    const form = ownSettingsForm.parse(await c.req.parseBody({ all: true }));
    const client = store.clients.get(c.req.param('id'));
    store.clients.update(client.id, {
      ...client,
      access: parseAccess(store, form),
      isPartOfWompLand: form.part_of_wompland === 'on',
    });
    return c.redirect(adminPathOf(client));
  });

  routes.post('/:id/approve', async (c) => {
    const { changes } = approveForm.parse(await c.req.parseBody());
    const client = store.clients.get(c.req.param('id'));
    const stored = store.clientDocuments.find(client.id);
    if (stored === undefined) return c.redirect(adminPathOf(client));
    const review = clientDocuments.review(client);
    if (review === undefined || JSON.stringify(review.changes) !== changes) {
      return c.html(await freshPage(c, stored, OUTDATED), 409);
    }
    store.clients.update(client.id, approve(client, review.changes));
    return c.redirect(pathOf(stored));
  });

  routes.post('/:id/take-away', async (c) => {
    const { item } = takeAwayForm.parse(await c.req.parseBody());
    const stored = store.clientDocuments.find(c.req.param('id'));
    if (stored === undefined) return c.redirect(adminPathOf({ id: c.req.param('id') }));
    // The app may ask for it again by now.
    await clientDocuments.read(stored);
    const client = store.clients.get(stored.clientId);
    const unlisted = clientDocuments.review(client)?.unlisted ?? [];
    const taken = unlisted.find((candidate) => JSON.stringify(candidate) === item);
    if (taken === undefined) return c.html(await freshPage(c, stored, OUTDATED), 409);
    store.clients.update(client.id, takeAway(client, taken));
    return c.redirect(pathOf(stored));
  });

  /** The app's page, after reading its document again. */
  async function freshPage(c: Context<AdminEnv>, stored: StoredDocument, notice?: string) {
    await clientDocuments.read(stored);
    const client = store.clients.get(stored.clientId);
    return appPage({
      user: c.var.session.user,
      client,
      document: store.clientDocuments.find(client.id) ?? stored,
      review: clientDocuments.review(client),
      groups: store.groups.list(),
      notice,
    });
  }

  return routes;
}

const OUTDATED =
  'Nothing was saved, because something changed while the page was open. This is how it is now.';

function pathOf({ clientId }: StoredDocument): string {
  return adminPathOf({ id: clientId });
}

/** Gives the app an address, or takes it away when `text` is empty. */
function setAddress(store: Store, client: Client, text: string): void {
  if (text === '') return store.clientDocuments.removeAddress(client.id);
  if (client.authentication.kind === 'public') {
    throw new InvalidClientError('Only a confidential app can have an address.');
  }
  const address = parseOrigin('Address', text);
  assertAddressIsFree(store, address, client);
  store.clientDocuments.setAddress(client.id, address);
}

/** An app that moved to another address keeps its id, so another app cannot start there with it. */
function assertIdIsFree(store: Store, id: ClientId): void {
  const holder = store.clients.find(id);
  if (holder === undefined) return;
  throw new InvalidClientError(`${holder.name} already has the client ID ${id}.`);
}

function assertAddressIsFree(store: Store, address: string, client?: Client): void {
  const holder = store.clientDocuments.findByAddress(address);
  if (holder === undefined || holder.clientId === client?.id) return;
  throw new InvalidClientError(
    `${store.clients.get(holder.clientId).name} already has this address.`,
  );
}
