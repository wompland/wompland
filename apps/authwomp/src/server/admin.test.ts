import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, signIn } from './testing.ts';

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
    assert.match(page, /Register an app/);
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
    assert.notEqual(client?.secretHash, secret);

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
    assert.equal(t.store.clients.list()[0]?.secretHash, null);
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
    assert.equal(updated.secretHash, client.secretHash);
  });

  it('replaces the secret and shows the new one once', async () => {
    const { client, secret } = await register();
    const response = await post(`/admin/clients/${client.id}/secret`, {});
    const replaced = secretOn(await response.text());
    assert.ok(replaced);
    assert.notEqual(replaced, secret);
    assert.notEqual(t.store.clients.get(client.id).secretHash, client.secretHash);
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
