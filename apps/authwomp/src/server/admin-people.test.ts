import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { UpstreamProfile } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import type { TemplateKey } from '../core/email-template.ts';
import { TestAuthenticator } from './testing-authenticator.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  FakeMailer,
  FakeProvider,
  formHeaders,
  ISSUER,
  registerClient,
  sessionCookieOf,
  signIn,
} from './testing.ts';

let t: TestApp;
let github: FakeProvider;
let mailer: FakeMailer;
let admin: SignedIn;
let client: Client;

const bobOnGitHub: UpstreamProfile = {
  provider: 'github',
  subject: '7',
  name: 'Bob',
  verifiedEmails: ['bob@example.com'],
};

beforeEach(async () => {
  github = new FakeProvider();
  mailer = new FakeMailer();
  t = await createTestApp({ providers: [github], mailer });
  admin = signIn(t, { name: 'Admin', isAdmin: true });
  client = registerClient(t, 'confidential');
});

async function post(path: string, form: Record<string, string> = {}, cookie = admin.cookie) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
}

async function page(path: string, cookie = admin.cookie): Promise<string> {
  const response = await t.app.request(path, { headers: { cookie } });
  assert.equal(response.status, 200);
  return response.text();
}

/** Signs in with GitHub as `profile`, all the way through the callback. */
async function signInWithGitHub(profile: UpstreamProfile): Promise<Response> {
  const started = await post('/login/github', { return_to: '/account' }, '');
  const state = new URL(started.headers.get('location') ?? '').searchParams.get('state');
  const binding = /authwomp_oauth=[^;]+/.exec(started.headers.get('set-cookie') ?? '')?.[0];
  github.profiles.set('code-1', profile);
  return t.app.request(`/login/github/callback?code=code-1&state=${state}`, {
    headers: { cookie: binding ?? assert.fail('no binding cookie') },
  });
}

/** Asks for an email link for `email` and follows it. */
async function signInWithEmail(email: string): Promise<Response> {
  await post('/login/email', { email, return_to: '/account' }, '');
  const token = new URL(mailer.lastLink(), ISSUER).searchParams.get('token') ?? '';
  return post('/login/email/verify', { token }, '');
}

/** Bob, signed in with GitHub, with an access token and a refresh token for the app. */
async function bobWithTokens() {
  const response = await signInWithGitHub(bobOnGitHub);
  const id = t.store.accounts.findIdentityOwner('github', '7') ?? assert.fail('no account');
  const grant = { clientId: client.id, userId: id, scopes: ['openid' as const], codeHash: '' };
  return {
    id,
    cookie: sessionCookieOf(response),
    accessToken: t.store.grants.createAccessToken(grant),
    refreshToken: t.store.grants.createRefreshToken({ ...grant, wompScopes: [], authTime: 1 }),
  };
}

async function userinfoStatus(token: string): Promise<number> {
  const response = await t.app.request('/userinfo', {
    headers: { authorization: `Bearer ${token}` },
  });
  return response.status;
}

async function sendEmailStatus(token: string): Promise<number> {
  const response = await t.app.request('/email/hello', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}',
  });
  return response.status;
}

async function refresh(refreshToken: string): Promise<Response> {
  return t.app.request('/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${client.id}:${CLIENT_SECRET}`).toString('base64')}`,
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
}

async function isSignedIn(cookie: string): Promise<boolean> {
  return (await t.app.request('/account', { headers: { cookie } })).status === 200;
}

describe('deleting an account', () => {
  it('asks first, naming the person and what stays in other Womps', async () => {
    const bob = await bobWithTokens();
    const confirm = await page(`/admin/users/${bob.id}/delete`);
    assert.match(confirm, /Delete Bob\?/);
    assert.match(confirm, /TubeWomp pipes and RiverWomp rivers, is not removed/);
    assert.match(confirm, new RegExp(bob.id));
    assert.equal(t.store.accounts.count(), 3);
  });

  it('ends their sessions and tokens', async () => {
    const bob = await bobWithTokens();
    assert.equal((await post(`/admin/users/${bob.id}/delete`)).status, 302);
    assert.equal(await isSignedIn(bob.cookie), false);
    assert.equal(await userinfoStatus(bob.accessToken), 401);
    assert.equal((await refresh(bob.refreshToken)).status, 400);
  });

  it('gives a new account to the next sign-in with the same provider', async () => {
    const bob = await bobWithTokens();
    await post(`/admin/users/${bob.id}/delete`);
    await signInWithGitHub(bobOnGitHub);
    const newId = t.store.accounts.findIdentityOwner('github', '7');
    assert.ok(newId);
    assert.notEqual(newId, bob.id);
  });

  it('gives a new account to the next sign-in with the same email', async () => {
    const bob = await bobWithTokens();
    await post(`/admin/users/${bob.id}/delete`);
    const response = await signInWithEmail('bob@example.com');
    assert.equal(response.status, 302);
    const newId = t.store.accounts.findIdentityOwner('email', 'bob@example.com');
    assert.ok(newId);
    assert.notEqual(newId, bob.id);
  });

  it('keeps other people, and the apps and templates the person made, credited to the admin', async () => {
    const carol = signIn(t, { name: 'Carol' });
    const bob = await bobWithTokens();
    const app = t.store.clients.create({
      name: 'Bob app',
      redirectUris: ['https://bob.example/cb'],
      authentication: { kind: 'public' },
      mayAskFor: [],
      mayConnect: false,
      isPartOfWompLand: false,
      access: { kind: 'everyone' },
      createdBy: bob.id,
    });
    t.store.emailTemplates.create(
      {
        key: 'hello' as TemplateKey,
        subject: 'Hi',
        body: 'Hi',
        to: { addresses: ['x@example.com'], signedInUser: false },
        replyToSignedInUser: false,
        allowedClientIds: [app.id],
      },
      bob.id,
    );
    await post(`/admin/users/${bob.id}/delete`);
    assert.deepEqual(
      t.store.accounts.list().map((user) => user.name),
      ['Admin', 'Admin', 'Carol'],
    );
    assert.equal(await isSignedIn(carol.cookie), true);
    assert.equal(t.store.clients.get(app.id).createdBy, admin.user.id);
    assert.equal(t.store.clients.get(client.id).name, 'App');
    assert.ok(t.store.emailTemplates.find('hello'));
  });
});

describe('blocking an account', () => {
  it('ends their sessions, and their tokens get invalid_token', async () => {
    const bob = await bobWithTokens();
    assert.equal((await post(`/admin/users/${bob.id}/block`)).status, 302);
    assert.equal(await isSignedIn(bob.cookie), false);
    assert.equal(await userinfoStatus(bob.accessToken), 401);
    assert.equal(await sendEmailStatus(bob.accessToken), 401);
    assert.equal((await refresh(bob.refreshToken)).status, 400);
  });

  it('refuses a sign-in with a provider', async () => {
    const bob = await bobWithTokens();
    await post(`/admin/users/${bob.id}/block`);
    const response = await signInWithGitHub(bobOnGitHub);
    assert.equal(response.status, 403);
    assert.match(await response.text(), /This account is blocked\./);
    assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /authwomp_session=/);
  });

  it('refuses a sign-in by email link', async () => {
    const bob = await bobWithTokens();
    await post(`/admin/users/${bob.id}/block`);
    const response = await signInWithEmail('bob@example.com');
    assert.equal(response.status, 403);
    assert.match(await response.text(), /This account is blocked\./);
    assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /authwomp_session=/);
  });

  it('refuses a sign-in with a passkey', async () => {
    const bob = await bobWithTokens();
    const authenticator = await addPasskey(bob.cookie);
    await post(`/admin/users/${bob.id}/block`);
    const response = await signInWithPasskey(authenticator);
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'This account is blocked.' });
    assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /authwomp_session=/);
  });

  it('lets them sign in again once unblocked', async () => {
    const bob = await bobWithTokens();
    await post(`/admin/users/${bob.id}/block`);
    await post(`/admin/users/${bob.id}/unblock`);
    const response = await signInWithGitHub(bobOnGitHub);
    assert.equal(response.status, 302);
    assert.equal(await isSignedIn(sessionCookieOf(response)), true);
  });

  it('shows the person as blocked, with a way to unblock them', async () => {
    const bob = await bobWithTokens();
    assert.match(await page(`/admin/users/${bob.id}`), /action="\/admin\/users\/[^"]+\/block"/);
    await post(`/admin/users/${bob.id}/block`);
    const person = await page(`/admin/users/${bob.id}`);
    assert.match(person, /They cannot sign in/);
    assert.match(person, /action="\/admin\/users\/[^"]+\/unblock"/);
  });
});

describe('the people list', () => {
  it('hides blocked people unless asked for them', async () => {
    const bob = await bobWithTokens();
    signIn(t, { name: 'Carol' });
    await post(`/admin/users/${bob.id}/block`);
    const active = await page('/admin');
    assert.match(active, /Carol/);
    assert.doesNotMatch(active, /href="\/admin\/users\/[^"]+"\s*>Bob</);
    assert.match(active, /Blocked \(1\)/);
    const blocked = await page('/admin?people=blocked');
    assert.match(blocked, /href="\/admin\/users\/[^"]+"\s*>Bob</);
    assert.doesNotMatch(blocked, /Carol/);
  });
});

describe('guards', () => {
  it('does not let an admin delete or block their own account', async () => {
    for (const action of ['delete', 'block']) {
      const response = await post(`/admin/users/${admin.user.id}/${action}`);
      assert.equal(response.status, 400);
      assert.match(await response.text(), new RegExp(`cannot ${action} your own account`));
    }
    assert.equal(await isSignedIn(admin.cookie), true);
  });

  it('keeps the last admin, who can only be reached as themselves', async () => {
    const admins = () => t.store.accounts.list().filter((user) => user.isAdmin);
    // registerClient made a second admin; delete it so only the acting admin is left.
    for (const other of admins().filter((user) => user.id !== admin.user.id)) {
      await post(`/admin/users/${other.id}/delete`);
    }
    assert.deepEqual(
      admins().map((user) => user.id),
      [admin.user.id],
    );
    await post(`/admin/users/${admin.user.id}/delete`);
    await post(`/admin/users/${admin.user.id}/block`);
    assert.equal(t.store.accounts.get(admin.user.id).blockedAt, undefined);
  });

  it('is for admins only', async () => {
    const carol = signIn(t, { name: 'Carol' });
    const bob = await bobWithTokens();
    assert.equal((await post(`/admin/users/${bob.id}/delete`, {}, carol.cookie)).status, 403);
    assert.equal((await post(`/admin/users/${bob.id}/block`, {}, carol.cookie)).status, 403);
    assert.equal(t.store.accounts.get(bob.id).blockedAt, undefined);
  });

  it('refuses a form posted from another site', async () => {
    const bob = await bobWithTokens();
    const response = await t.app.request(`/admin/users/${bob.id}/delete`, {
      method: 'POST',
      headers: { ...formHeaders(admin.cookie), origin: 'https://evil.example' },
    });
    assert.equal(response.status, 403);
    assert.equal(t.store.accounts.get(bob.id).name, 'Bob');
  });
});

async function postJson(path: string, body: unknown, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ISSUER };
  if (cookie !== undefined) headers['cookie'] = cookie;
  return t.app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function addPasskey(cookie: string): Promise<TestAuthenticator> {
  const authenticator = new TestAuthenticator(ISSUER);
  const options = await (await postJson('/account/passkeys/options', {}, cookie)).json();
  const { ticket, options: creation } = options as {
    ticket: string;
    options: Parameters<TestAuthenticator['register']>[0];
  };
  const response = authenticator.register(creation);
  const added = await postJson('/account/passkeys/verify', { ticket, response }, cookie);
  assert.equal(added.status, 200);
  return authenticator;
}

async function signInWithPasskey(authenticator: TestAuthenticator): Promise<Response> {
  const options = await (await postJson('/login/passkey/options', {})).json();
  const { ticket, options: request } = options as {
    ticket: string;
    options: Parameters<TestAuthenticator['authenticate']>[0];
  };
  return postJson('/login/passkey/verify', {
    ticket,
    response: authenticator.authenticate(request),
  });
}
