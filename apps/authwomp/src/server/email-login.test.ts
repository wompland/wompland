import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders, sessionCookieOf, signIn } from './testing.ts';

let t: TestApp;
let mailer: FakeMailer;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
});

async function post(path: string, form: Record<string, string>, cookie?: string) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
}

/** Opens the emailed link and presses Continue, as a person would. */
async function followLink(cookie?: string): Promise<Response> {
  const page = await t.app.request(mailer.lastLink());
  assert.equal(page.status, 200);
  const token = /name="token" value="([^"]+)"/.exec(await page.text())?.[1];
  assert.ok(token);
  return post('/login/email/verify', { token }, cookie);
}

describe('signing in with an email link', () => {
  it('offers the email form only when a mailer is configured', async () => {
    assert.match(await (await t.app.request('/login')).text(), /Email me a sign-in link/);
    const without = await createTestApp();
    assert.doesNotMatch(await (await without.app.request('/login')).text(), /Email me/);
  });

  it('emails a link that signs in a new user with a verified email', async () => {
    const sent = await post('/login/email', {
      email: 'Ada@Example.com',
      return_to: '/authorize?x=1',
    });
    assert.equal(sent.status, 200);
    assert.equal(mailer.sent[0]?.to, 'ada@example.com');
    assert.match(mailer.sent[0]?.html ?? '', /href="https:\/\/auth\.example\/login\/email\/verify/);

    const response = await followLink();
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/authorize?x=1');
    sessionCookieOf(response);
    const [user] = t.store.listUsers();
    assert.equal(user?.name, 'ada');
    assert.deepEqual(t.store.listIdentities(user?.id ?? assert.fail())[0]?.verifiedEmails, [
      'ada@example.com',
    ]);
  });

  it('signs in the user who already holds that verified email', async () => {
    const ada = signIn(t, { name: 'Ada' });
    t.store.recordIdentity(ada.user.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com'],
    });
    await post('/login/email', { email: 'ada@example.com' });
    await followLink();
    assert.equal(t.store.findIdentityOwner('email', 'ada@example.com'), ada.user.id);
  });

  it('works once', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    const link = mailer.lastLink();
    assert.equal((await followLink()).status, 302);
    const token = new URL(link, 'https://auth.example').searchParams.get('token') ?? '';
    assert.equal((await post('/login/email/verify', { token })).status, 400);
  });

  it('expires after 15 minutes', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    t.clock.advance(15 * 60_000);
    assert.equal((await followLink()).status, 400);
    assert.equal(t.store.countUsers(), 0);
  });

  it('does not sign in when the link is only opened', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    await t.app.request(mailer.lastLink());
    assert.equal(t.store.countUsers(), 0);
    assert.equal((await followLink()).status, 302);
  });

  it('refuses an address that is not an email', async () => {
    assert.equal((await post('/login/email', { email: 'not-an-email' })).status, 400);
    assert.equal(mailer.sent.length, 0);
  });

  it('says so when the email cannot be sent', async () => {
    mailer.failing = true;
    assert.equal((await post('/login/email', { email: 'ada@example.com' })).status, 502);
  });
});

describe('adding an email address from /account', () => {
  it('attaches the address once the signed-in user follows the link', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const response = await post('/account/link/email', { email: 'bob@example.com' }, bob.cookie);
    assert.equal(response.headers.get('location'), '/account?notice=email-sent');
    assert.equal(mailer.sent[0]?.subject, 'Confirm your email address');

    const linked = await followLink(bob.cookie);
    assert.equal(linked.headers.get('location'), '/account?notice=linked');
    assert.equal(t.store.findIdentityOwner('email', 'bob@example.com'), bob.user.id);
  });

  it('refuses the link in a browser where that user is not signed in', async () => {
    const bob = signIn(t, { name: 'Bob' });
    await post('/account/link/email', { email: 'bob@example.com' }, bob.cookie);
    assert.equal((await followLink()).status, 403);
    assert.equal(t.store.findIdentityOwner('email', 'bob@example.com'), undefined);
  });

  it('refuses an address another user already signs in with', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'shared@example.com',
      verifiedEmails: ['shared@example.com'],
    });
    const bob = signIn(t, { name: 'Bob' });
    await post('/account/link/email', { email: 'shared@example.com' }, bob.cookie);
    assert.equal((await followLink(bob.cookie)).status, 409);
  });
});
