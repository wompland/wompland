import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { hashToken } from '../core/ids.ts';
import type { Client } from '../core/client.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, ISSUER, signIn } from './testing.ts';

let t: TestApp;
let admin: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  admin = signIn(t, { name: 'Admin', isAdmin: true });
});

async function post(path: string, form: Record<string, string>, cookie = admin.cookie) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
}

function secretOn(page: string): string | undefined {
  return /Client secret<\/dt>\s*<dd><code[^>]*>([^<]+)<\/code>/.exec(page)?.[1];
}

describe('/admin', () => {
  it('is for admins only', async () => {
    const bob = signIn(t, { name: 'Bob' });
    assert.equal((await t.app.request('/admin', { headers: { cookie: bob.cookie } })).status, 403);
    assert.equal((await post('/admin/clients', { name: 'X' }, bob.cookie)).status, 403);
    assert.equal((await t.app.request('/admin')).status, 302);
  });

  it('lists apps and people', async () => {
    signIn(t, { name: 'Bob' });
    const page = await (
      await t.app.request('/admin', { headers: { cookie: admin.cookie } })
    ).text();
    assert.match(page, /Add an app/);
    assert.match(page, /Bob/);
  });
});

describe('registering an app', () => {
  it('shows a confidential client its secret once, and keeps only the hash', async () => {
    const response = await post('/admin/clients', {
      name: 'TubeWomp',
      redirect_uris: 'https://tube.example/callback\nhttp://localhost:8787/callback',
      kind: 'confidential',
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const secret = secretOn(await response.text());
    assert.ok(secret);
    const [client] = t.store.clients.list();
    assert.deepEqual(client?.redirectUris, [
      'https://tube.example/callback',
      'http://localhost:8787/callback',
    ]);
    assert.deepEqual(client?.authentication, { kind: 'secret', hash: hashToken(secret) });

    const edit = await t.app.request(`/admin/clients/${client?.id}`, {
      headers: { cookie: admin.cookie },
    });
    assert.doesNotMatch(await edit.text(), new RegExp(secret));
  });

  it('registers a public client without a secret', async () => {
    const response = await post('/admin/clients', {
      name: 'SPA',
      redirect_uris: 'https://spa.example/cb',
      kind: 'public',
    });
    assert.equal(secretOn(await response.text()), undefined);
    assert.deepEqual(t.store.clients.list()[0]?.authentication, { kind: 'public' });
  });

  it('refuses a redirect URI that is not https, and keeps what was typed', async () => {
    const response = await post('/admin/clients', {
      name: 'App',
      redirect_uris: 'http://app.example/cb',
      kind: 'confidential',
    });
    assert.equal(response.status, 400);
    const page = await response.text();
    assert.match(page, /must use https/);
    assert.match(page, /http:\/\/app\.example\/cb/);
    assert.deepEqual(t.store.clients.list(), []);
  });

  it('refuses a form posted from another site', async () => {
    const response = await t.app.request('/admin/clients', {
      method: 'POST',
      headers: { ...formHeaders(admin.cookie), origin: 'https://evil.example' },
      body: new URLSearchParams({ name: 'X', redirect_uris: 'https://x.example/cb' }),
    });
    assert.equal(response.status, 403);
  });
});

describe('what an app offers and may ask other womps for', () => {
  const opmlWomp = {
    name: 'OpmlWomp',
    redirect_uris: 'https://opml.example/auth/callback',
    api: 'opmlwomp',
    api_address: 'https://opml.example/',
  };

  it('saves the API and the scopes, and shows them again', async () => {
    await post('/admin/clients', { ...opmlWomp, scopes: 'tubewomp.titles.read' });
    const [client] = t.store.clients.list();
    assert.deepEqual(client?.api, { destination: 'opmlwomp', address: 'https://opml.example' });
    assert.deepEqual(client?.mayAskFor, ['tubewomp.titles.read']);
    const page = await (
      await t.app.request(`/admin/clients/${client?.id}`, { headers: { cookie: admin.cookie } })
    ).text();
    assert.match(page, /value="opmlwomp"\s+selected/);
    assert.match(page, /value="tubewomp\.titles\.read"\s+checked/);
  });

  it('saves whether it may keep a connection, and shows it again', async () => {
    const settings = { ...opmlWomp, scopes: 'tubewomp.titles.read' };
    await post('/admin/clients', { ...settings, may_connect: 'on' });
    const { id, mayConnect } = t.store.clients.list()[0] ?? assert.fail();
    assert.equal(mayConnect, true);
    const page = await t.app.request(`/admin/clients/${id}`, { headers: { cookie: admin.cookie } });
    assert.match(await page.text(), /name="may_connect"\s+checked/);
    await post(`/admin/clients/${id}`, settings);
    assert.equal(t.store.clients.get(id).mayConnect, false);
  });

  it('saves whether it is part of WompLand, and shows it again', async () => {
    await post('/admin/clients', { ...opmlWomp, part_of_wompland: 'on' });
    const { id, isPartOfWompLand } = t.store.clients.list()[0] ?? assert.fail();
    assert.equal(isPartOfWompLand, true);
    const page = await t.app.request(`/admin/clients/${id}`, { headers: { cookie: admin.cookie } });
    assert.match(await page.text(), /name="part_of_wompland"\s+checked/);
    await post(`/admin/clients/${id}`, opmlWomp);
    assert.equal(t.store.clients.get(id).isPartOfWompLand, false);
  });

  it('starts an app with neither', async () => {
    await post('/admin/clients', { name: 'App', redirect_uris: 'https://app.example/cb' });
    const [client] = t.store.clients.list();
    assert.equal(client?.api, undefined);
    assert.deepEqual(client?.mayAskFor, []);
  });

  it('keeps its own API address when it is saved again', async () => {
    await post('/admin/clients', opmlWomp);
    const { id } = t.store.clients.list()[0] ?? assert.fail();
    const response = await post(`/admin/clients/${id}`, { ...opmlWomp, name: 'Renamed' });
    assert.equal(response.status, 302);
  });

  const refusals: [string, Record<string, string>, RegExp][] = [
    ['an address with a path', { api_address: 'https://opml.example/api' }, /nothing after/],
    ['an API with no address', { api_address: '' }, /API address is missing/],
    ['an address with no API', { api: '' }, /Choose which API/],
    [
      'a public app that asks for scopes',
      { kind: 'public', scopes: 'tubewomp.titles.read' },
      /Only a confidential app/,
    ],
    [
      'a public app that may keep a connection',
      { kind: 'public', may_connect: 'on' },
      /Only a confidential app/,
    ],
  ];
  for (const [what, change, message] of refusals) {
    it(`refuses ${what}`, async () => {
      const response = await post('/admin/clients', { ...opmlWomp, ...change });
      assert.equal(response.status, 400);
      assert.match(await response.text(), message);
      assert.deepEqual(t.store.clients.list(), []);
    });
  }

  it('refuses the address of AuthWomp itself as that of an API', async () => {
    const response = await post('/admin/clients', { ...opmlWomp, api_address: ISSUER });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /AuthWomp itself has this API address/);
  });

  it('refuses an API address that another app has', async () => {
    await post('/admin/clients', opmlWomp);
    const response = await post('/admin/clients', { ...opmlWomp, name: 'Copy' });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /OpmlWomp already has this API address/);
  });
});

describe('managing an app', () => {
  async function register() {
    const response = await post('/admin/clients', {
      name: 'App',
      redirect_uris: 'https://app.example/cb',
      kind: 'confidential',
    });
    return {
      client: t.store.clients.list()[0] ?? assert.fail(),
      secret: secretOn(await response.text()),
    };
  }

  it('edits the name and redirect URIs', async () => {
    const { client } = await register();
    await post(`/admin/clients/${client.id}`, {
      name: 'Renamed',
      redirect_uris: 'https://app.example/new',
    });
    const updated = t.store.clients.get(client.id);
    assert.equal(updated.name, 'Renamed');
    assert.deepEqual(updated.redirectUris, ['https://app.example/new']);
    assert.deepEqual(updated.authentication, client.authentication);
  });

  it('replaces the secret and shows the new one once', async () => {
    const { client, secret } = await register();
    const response = await post(`/admin/clients/${client.id}/secret`, {});
    const replaced = secretOn(await response.text());
    assert.ok(replaced);
    assert.notEqual(replaced, secret);
    assert.notDeepEqual(t.store.clients.get(client.id).authentication, client.authentication);
  });

  /** Sends the form of an app, whose last part arrives only once `meanwhile` is done. */
  async function saveSlowly({ id, name }: Client, meanwhile: () => unknown): Promise<Response> {
    const form = new URLSearchParams({ name, redirect_uris: 'https://app.example/new' });
    async function* parts() {
      yield Buffer.from('access=everyone&');
      await meanwhile();
      yield Buffer.from(form.toString());
    }
    return t.app.request(`/admin/clients/${id}`, {
      method: 'POST',
      headers: formHeaders(admin.cookie),
      body: ReadableStream.from(parts()),
      duplex: 'half',
    });
  }

  it('keeps a secret that was replaced while the form was sent', async () => {
    const { client } = await register();
    const authentication = { kind: 'secret', hash: 'new' } as const;
    await saveSlowly(client, () => {
      t.store.clients.update(client.id, { ...client, authentication });
    });
    const saved = t.store.clients.get(client.id);
    assert.deepEqual(saved.redirectUris, ['https://app.example/new']);
    assert.deepEqual(saved.authentication, authentication);
  });

  it('saves nothing when the app was given an address while the form was sent', async () => {
    const { client } = await register();
    await saveSlowly(client, () => {
      t.store.clientDocuments.setAddress(client.id, 'https://app.example');
    });
    assert.deepEqual(t.store.clients.get(client.id), client);
  });

  it('deletes an app', async () => {
    const { client } = await register();
    await post(`/admin/clients/${client.id}/delete`, {});
    assert.equal(t.store.clients.find(client.id), undefined);
  });

  it('answers 404 for an unknown app', async () => {
    const response = await t.app.request('/admin/clients/nope', {
      headers: { cookie: admin.cookie },
    });
    assert.equal(response.status, 404);
  });
});

describe('admin rights', () => {
  it('lets an admin grant and revoke admin', async () => {
    const bob = signIn(t, { name: 'Bob' });
    await post(`/admin/users/${bob.user.id}/admin`, { admin: 'on' });
    assert.equal(t.store.accounts.get(bob.user.id).isAdmin, true);
    await post(`/admin/users/${bob.user.id}/admin`, { admin: 'off' });
    assert.equal(t.store.accounts.get(bob.user.id).isAdmin, false);
  });

  it('does not let an admin remove their own admin rights', async () => {
    const response = await post(`/admin/users/${admin.user.id}/admin`, { admin: 'off' });
    assert.equal(response.status, 400);
    assert.equal(t.store.accounts.get(admin.user.id).isAdmin, true);
  });
});

describe('signing keys', () => {
  const kids = () => t.signingKeys.jwks().keys.map(({ kid }) => kid);

  async function adminPage(): Promise<string> {
    return (await t.app.request('/admin', { headers: { cookie: admin.cookie } })).text();
  }

  it('rotates the key, then offers no second rotation until it is done', async () => {
    assert.match(await adminPage(), /Rotate signing key/);
    assert.equal((await post('/admin/keys/rotate', {})).status, 302);
    assert.equal(kids().length, 2);
    const page = await adminPage();
    assert.match(page, /Signs from 2026-01-02 00:00 UTC/);
    assert.doesNotMatch(page, /Rotate signing key/);
  });

  it('asks before it replaces the key', async () => {
    const [old] = kids();
    const asked = await t.app.request('/admin/keys/replace', { headers: { cookie: admin.cookie } });
    assert.match(await asked.text(), /Replace the signing key now\?/);
    assert.deepEqual(kids(), [old]);
    await post('/admin/keys/replace', {});
    assert.equal(kids().length, 1);
    assert.notEqual(kids()[0], old);
  });

  it('is for admins only', async () => {
    const before = kids();
    const bob = signIn(t, { name: 'Bob' });
    assert.equal((await post('/admin/keys/rotate', {}, bob.cookie)).status, 403);
    assert.equal((await post('/admin/keys/replace', {}, bob.cookie)).status, 403);
    assert.deepEqual(kids(), before);
  });
});
