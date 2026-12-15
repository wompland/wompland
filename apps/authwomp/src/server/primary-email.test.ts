import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { TemplateKey } from '../core/email-template.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders, registerClient, signIn } from './testing.ts';

let t: TestApp;
let mailer: FakeMailer;
let client: Client;
let ada: SignedIn;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
  client = registerClient(t, 'public');
  ada = signIn(t, { name: 'Ada', username: 'ada' });
  addEmail('github', 'ada@work.example', '2026-01-02T00:00:00.000Z');
});

/** Gives Ada a sign-in with a verified email, last used at `usedAt`. */
function addEmail(provider: 'github' | 'wordpress', email: string, usedAt: string): void {
  t.clock.ms = Date.parse(usedAt);
  t.store.accounts.recordIdentity(ada.user.id, {
    provider,
    subject: email,
    verifiedEmails: [email],
  });
}

async function accountPage(): Promise<string> {
  return (await t.app.request('/account', { headers: { cookie: ada.cookie } })).text();
}

async function choosePrimary(email: string): Promise<Response> {
  return t.app.request('/account/primary-email', {
    method: 'POST',
    headers: formHeaders(ada.cookie),
    body: new URLSearchParams({ email }),
  });
}

async function emailClaim(): Promise<unknown> {
  const token = t.store.grants.createAccessToken({
    clientId: client.id,
    userId: ada.user.id,
    scopes: ['openid', 'email'],
    codeHash: '',
  });
  const response = await t.app.request('/userinfo', {
    headers: { authorization: `Bearer ${token}` },
  });
  return ((await response.json()) as { email?: string }).email;
}

async function sentFrom(): Promise<string | undefined> {
  t.store.emailTemplates.create(
    {
      key: `from-${mailer.sent.length}` as TemplateKey,
      subject: 'Hi',
      body: 'From {{user.email}}',
      to: { addresses: ['andrew@example.com'], signedInUser: false },
      replyToSignedInUser: false,
      allowedClientIds: [client.id],
    },
    ada.user.id,
  );
  const token = t.store.grants.createAccessToken({
    clientId: client.id,
    userId: ada.user.id,
    scopes: ['openid'],
    codeHash: '',
  });
  const response = await t.app.request(`/email/from-${mailer.sent.length}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 202);
  return mailer.sent.at(-1)?.text;
}

describe('the primary email', () => {
  it('shows a lone email as it is, with no choice to make', async () => {
    const page = await accountPage();
    assert.match(page, /ada@work\.example/);
    assert.doesNotMatch(page, /name="email"[\s\S]*?Save email/);
  });

  it('offers a choice once there are two verified emails', async () => {
    addEmail('wordpress', 'ada@home.example', '2026-01-03T00:00:00.000Z');
    const page = await accountPage();
    assert.match(page, /action="\/account\/primary-email"/);
    assert.match(page, /<option value="ada@home\.example" selected>/);
    assert.match(page, /<option value="ada@work\.example" >/);
  });

  it('changes the email claim and the {{user.email}} of a send', async () => {
    addEmail('wordpress', 'ada@home.example', '2026-01-03T00:00:00.000Z');
    assert.equal(await emailClaim(), 'ada@home.example');
    const response = await choosePrimary('ada@work.example');
    assert.equal(response.headers.get('location'), '/account?notice=primary-email-saved');
    assert.equal(await emailClaim(), 'ada@work.example');
    assert.equal(await sentFrom(), 'From ada@work.example');
  });

  it('falls back to the most recently used email once the primary one is gone', async () => {
    addEmail('wordpress', 'ada@home.example', '2026-01-03T00:00:00.000Z');
    await choosePrimary('ada@work.example');
    t.store.accounts.deleteIdentity(ada.user.id, 'github', 'ada@work.example');
    assert.equal(await emailClaim(), 'ada@home.example');
    assert.equal(await sentFrom(), 'From ada@home.example');
  });

  it('refuses an email the person has not verified', async () => {
    const response = await choosePrimary('eve@example.com');
    assert.equal(response.status, 400);
    assert.match(await response.text(), /not one of your confirmed email addresses/);
    assert.equal(t.store.accounts.get(ada.user.id).primaryEmail, undefined);
  });
});
