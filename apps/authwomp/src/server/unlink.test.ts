import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { UpstreamProfile } from '../core/account.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, signIn } from './testing.ts';

let t: TestApp;
let ada: SignedIn;

const github: UpstreamProfile = {
  provider: 'github',
  subject: '42',
  username: 'ada',
  verifiedEmails: ['ada@example.com'],
};
const email: UpstreamProfile = {
  provider: 'email',
  subject: 'ada@example.com',
  verifiedEmails: ['ada@example.com'],
};

beforeEach(async () => {
  t = await createTestApp();
  ada = signIn(t, { name: 'Ada' });
});

function removeIdentity(cookie: string, profile: UpstreamProfile): Promise<Response> {
  return Promise.resolve(
    t.app.request('/account/identities/delete', {
      method: 'POST',
      headers: formHeaders(cookie),
      body: new URLSearchParams({
        provider: profile.provider,
        subject: profile.subject,
      }).toString(),
    }),
  );
}

function providersOf(signedIn: SignedIn): string[] {
  return t.store.accounts.listIdentities(signedIn.user.id).map(({ provider }) => provider);
}

describe('removing a way to sign in', () => {
  it('removes one of several sign-ins', async () => {
    t.store.accounts.recordIdentity(ada.user.id, github);
    t.store.accounts.recordIdentity(ada.user.id, email);
    const response = await removeIdentity(ada.cookie, github);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/account?notice=identity-removed');
    assert.deepEqual(providersOf(ada), ['email']);
  });

  it('lets the removed sign-in start a new account next time', async () => {
    t.store.accounts.recordIdentity(ada.user.id, github);
    t.store.accounts.recordIdentity(ada.user.id, email);
    await removeIdentity(ada.cookie, github);
    assert.equal(t.store.accounts.findIdentityOwner('github', '42'), undefined);
  });

  it('keeps the only sign-in', async () => {
    t.store.accounts.recordIdentity(ada.user.id, github);
    const response = await removeIdentity(ada.cookie, github);
    assert.equal(response.headers.get('location'), '/account?notice=last-sign-in');
    assert.deepEqual(providersOf(ada), ['github']);
  });

  it('counts passkeys as ways to sign in', async () => {
    t.store.accounts.recordIdentity(ada.user.id, github);
    t.store.accounts.addPasskey({
      credentialId: 'cred-1',
      userId: ada.user.id,
      publicKey: new Uint8Array([1]),
      counter: 0,
      transports: [],
      name: 'Laptop',
    });
    await removeIdentity(ada.cookie, github);
    assert.deepEqual(providersOf(ada), []);
  });

  it("cannot remove someone else's sign-in", async () => {
    const grace = signIn(t, { name: 'Grace' });
    t.store.accounts.recordIdentity(grace.user.id, github);
    t.store.accounts.recordIdentity(grace.user.id, email);
    t.store.accounts.recordIdentity(ada.user.id, { ...email, subject: 'ada@other.example' });
    t.store.accounts.recordIdentity(ada.user.id, { ...github, subject: '7' });
    await removeIdentity(ada.cookie, github);
    assert.deepEqual(providersOf(grace), ['github', 'email']);
  });

  it('shows a remove button only when another sign-in remains', async () => {
    t.store.accounts.recordIdentity(ada.user.id, github);
    const page = async (): Promise<string> =>
      (await t.app.request('/account', { headers: { cookie: ada.cookie } })).text();
    const removeForm = 'action="/account/identities/delete"';
    assert.equal((await page()).includes(removeForm), false);
    t.store.accounts.recordIdentity(ada.user.id, email);
    assert.equal((await page()).includes(removeForm), true);
  });

  it('explains why the only sign-in stays', async () => {
    const response = await t.app.request('/account?notice=last-sign-in', {
      headers: { cookie: ada.cookie },
    });
    assert.match(await response.text(), /only way to sign in/);
  });
});

describe('removing a passkey', () => {
  it('keeps a passkey that is the only way to sign in', async () => {
    t.store.accounts.addPasskey({
      credentialId: 'cred-1',
      userId: ada.user.id,
      publicKey: new Uint8Array([1]),
      counter: 0,
      transports: [],
      name: 'Laptop',
    });
    const response = await t.app.request('/account/passkeys/cred-1/delete', {
      method: 'POST',
      headers: formHeaders(ada.cookie),
    });
    assert.equal(response.headers.get('location'), '/account?notice=last-sign-in');
    assert.equal(t.store.accounts.listPasskeys(ada.user.id).length, 1);
  });
});
