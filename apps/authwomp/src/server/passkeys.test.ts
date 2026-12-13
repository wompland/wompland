import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { TestAuthenticator } from './testing-authenticator.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, ISSUER, sessionCookieOf, signIn } from './testing.ts';

let t: TestApp;
let ada: SignedIn;
let authenticator: TestAuthenticator;

beforeEach(async () => {
  t = await createTestApp();
  ada = signIn(t, { name: 'Ada' });
  authenticator = new TestAuthenticator(ISSUER);
});

interface Ceremony<Options> {
  ticket: string;
  options: Options;
}
type RegistrationOptions = { challenge: string; rp: { id?: string } };
type SignInOptions = { challenge: string; rpId?: string };

async function postJson(path: string, body: unknown, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ISSUER };
  if (cookie !== undefined) headers['cookie'] = cookie;
  return t.app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function options<T>(path: string, cookie?: string): Promise<Ceremony<T>> {
  const response = await postJson(path, {}, cookie);
  assert.equal(response.status, 200);
  return (await response.json()) as Ceremony<T>;
}

async function addPasskey(name = 'My laptop'): Promise<Response> {
  const { ticket, options: creation } = await options<RegistrationOptions>(
    '/account/passkeys/options',
    ada.cookie,
  );
  const response = authenticator.register(creation);
  return postJson('/account/passkeys/verify', { ticket, response, name }, ada.cookie);
}

async function signInWithPasskey(returnTo?: string): Promise<Response> {
  const { ticket, options: request } = await options<SignInOptions>('/login/passkey/options');
  const response = authenticator.authenticate(request);
  return postJson('/login/passkey/verify', { ticket, response, returnTo });
}

describe('adding a passkey from /account', () => {
  it('stores the passkey for the signed-in user', async () => {
    const response = await addPasskey();
    assert.equal(response.status, 200);
    const [passkey] = t.store.accounts.listPasskeys(ada.user.id);
    assert.equal(passkey?.credentialId, authenticator.credentialId);
    assert.equal(passkey?.name, 'My laptop');
  });

  it('asks for a discoverable, user-verified passkey for this origin', async () => {
    const { options: creation } = await options<{
      rp: { id: string };
      authenticatorSelection: { residentKey: string; userVerification: string };
    }>('/account/passkeys/options', ada.cookie);
    assert.equal(creation.rp.id, 'auth.example');
    assert.equal(creation.authenticatorSelection.residentKey, 'required');
    assert.equal(creation.authenticatorSelection.userVerification, 'required');
  });

  it('refuses a passkey that did not verify the user', async () => {
    authenticator.userVerified = false;
    assert.equal((await addPasskey()).status, 400);
    assert.deepEqual(t.store.accounts.listPasskeys(ada.user.id), []);
  });

  it('refuses a response made for another origin', async () => {
    authenticator = new TestAuthenticator('https://evil.example');
    assert.equal((await addPasskey()).status, 400);
    assert.deepEqual(t.store.accounts.listPasskeys(ada.user.id), []);
  });

  it('refuses a challenge ticket issued to another user', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const { ticket, options: creation } = await options<RegistrationOptions>(
      '/account/passkeys/options',
      bob.cookie,
    );
    const response = authenticator.register(creation);
    const result = await postJson('/account/passkeys/verify', { ticket, response }, ada.cookie);
    assert.equal(result.status, 400);
  });

  it('removes a passkey when another way to sign in remains', async () => {
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'github',
      subject: '42',
      verifiedEmails: [],
    });
    await addPasskey();
    await t.app.request(`/account/passkeys/${authenticator.credentialId}/delete`, {
      method: 'POST',
      headers: formHeaders(ada.cookie),
    });
    assert.deepEqual(t.store.accounts.listPasskeys(ada.user.id), []);
  });

  it('needs a session', async () => {
    const response = await postJson('/account/passkeys/options', {});
    assert.equal(response.status, 302);
  });
});

describe('signing in with a passkey', () => {
  it('signs in as the passkey owner and returns where they were going', async () => {
    await addPasskey();
    const response = await signInWithPasskey('/authorize?x=1');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { redirect: '/authorize?x=1' });
    const account = await t.app.request('/account', {
      headers: { cookie: sessionCookieOf(response) },
    });
    assert.match(await account.text(), /Ada/);
  });

  it('records the new signature counter', async () => {
    await addPasskey();
    await signInWithPasskey();
    assert.equal(t.store.accounts.listPasskeys(ada.user.id)[0]?.counter, 1);
  });

  it('never returns to another site', async () => {
    await addPasskey();
    const response = await signInWithPasskey('https://evil.example/');
    assert.deepEqual(await response.json(), { redirect: '/account' });
  });

  it('asks the passkey to verify the user', async () => {
    const { options: request } = await options<{ userVerification: string }>(
      '/login/passkey/options',
    );
    assert.equal(request.userVerification, 'required');
  });

  it('refuses a sign-in that did not verify the user', async () => {
    await addPasskey();
    authenticator.userVerified = false;
    assert.equal((await signInWithPasskey()).status, 400);
  });

  it('refuses a passkey that is not registered', async () => {
    assert.equal((await signInWithPasskey()).status, 400);
  });

  it('counts passkey sign-ins and refusals', async () => {
    await addPasskey();
    await signInWithPasskey();
    authenticator.userVerified = false;
    await signInWithPasskey();
    assert.equal(await t.counted('authwomp.sign_ins', { method: 'passkey', result: 'signIn' }), 1);
    assert.equal(await t.counted('authwomp.sign_ins', { method: 'passkey', result: 'failed' }), 1);
  });

  it('refuses a challenge ticket the second time', async () => {
    await addPasskey();
    const { ticket, options: request } = await options<SignInOptions>('/login/passkey/options');
    const response = authenticator.authenticate(request);
    assert.equal((await postJson('/login/passkey/verify', { ticket, response })).status, 200);
    const again = authenticator.authenticate(request);
    assert.equal(
      (await postJson('/login/passkey/verify', { ticket, response: again })).status,
      400,
    );
  });

  it('refuses a malformed body', async () => {
    const response = await t.app.request('/login/passkey/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });
    assert.equal(response.status, 400);
  });
});
