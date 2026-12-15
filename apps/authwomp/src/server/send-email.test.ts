import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { EmailTemplate, TemplateKey } from '../core/email-template.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, FakeMailer, registerClient, signIn } from './testing.ts';

let t: TestApp;
let mailer: FakeMailer;
let client: Client;
let ada: SignedIn;
let token: string;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
  client = registerClient(t, 'public');
  ada = signIn(t, { name: 'Ada', username: null });
  t.store.accounts.recordIdentity(ada.user.id, {
    provider: 'github',
    subject: '42',
    verifiedEmails: ['ada@example.com'],
  });
  token = tokenFor(client);
  saveTemplate();
});

function tokenFor(app: Client, userId = ada.user.id): string {
  return t.store.grants.createAccessToken({
    clientId: app.id,
    userId,
    scopes: ['openid', 'profile', 'email'],
    codeHash: '',
  });
}

function saveTemplate(overrides: Partial<EmailTemplate> = {}): void {
  t.store.emailTemplates.create(
    {
      key: 'beta' as TemplateKey,
      subject: 'Beta: {{user.name}} {{why}}',
      body: 'Why: {{why}}\nVia {{app.name}}',
      to: { addresses: ['andrew@example.com'], signedInUser: false },
      replyToSignedInUser: false,
      allowedClientIds: [client.id],
      ...overrides,
    },
    ada.user.id,
  );
}

async function send(body: unknown = { why: 'Fun' }, key = 'beta', bearer = token) {
  return t.app.request(`/email/${key}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Saves the template so that sending it adds the sender to a new Beta group, and returns that group's members. */
function addSenderToBeta(overrides: Partial<EmailTemplate> = {}): () => string[] {
  const beta = t.store.groups.create('Beta');
  t.store.emailTemplates.delete('beta' as TemplateKey);
  saveTemplate({ addSenderTo: beta.id, ...overrides });
  return () =>
    [...t.store.groups.idsByUser()].flatMap(([userId, ids]) =>
      ids.includes(beta.id) ? [userId] : [],
    );
}

describe('POST /email/:key', () => {
  it('fills in the template and sends it, answering 202', async () => {
    const response = await send({ why: 'Fun' });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { sent: true });
    assert.deepEqual(mailer.sent, [
      {
        to: 'andrew@example.com',
        subject: 'Beta: Ada Fun',
        text: 'Why: Fun\nVia App',
        html: 'Why: Fun<br>\nVia App',
      },
    ]);
    assert.equal(
      await t.counted('authwomp.template_emails', { template: 'beta', result: 'sent' }),
      1,
    );
  });

  it('lets other origins call it', async () => {
    const response = await t.app.request('/email/beta', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://wompland.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.match(
      response.headers.get('access-control-allow-headers') ?? '',
      /authorization,\s*content-type/,
    );
  });

  it('lets other origins read Retry-After on a 429', async () => {
    await send();
    const response = await t.app.request('/email/beta', {
      method: 'POST',
      headers: {
        origin: 'https://wompland.example',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ why: 'Fun' }),
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.get('access-control-expose-headers'), 'Retry-After');
  });

  it('refuses a request without a valid token with 401', async () => {
    const response = await send({ why: 'Fun' }, 'beta', 'nonsense');
    assert.equal(response.status, 401);
    assert.equal(((await response.json()) as { error: string }).error, 'invalid_token');
    assert.match(response.headers.get('www-authenticate') ?? '', /invalid_token/);
  });

  it('answers 503 when no mailer is configured', async () => {
    t = await createTestApp();
    client = registerClient(t, 'public');
    ada = signIn(t);
    const response = await send({}, 'beta', tokenFor(client));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'mail_unavailable' });
  });

  it('answers 404 for a template that does not exist', async () => {
    const response = await send({}, 'nope');
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'unknown_template', key: 'nope' });
  });

  it('answers 403, before checking the fields, when the app may not send the template', async () => {
    const other = registerClient(t, 'public');
    const response = await send({ wrong: 1 }, 'beta', tokenFor(other));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'app_not_allowed' });
    assert.deepEqual(mailer.sent, []);
  });

  it('answers 400 with every field that is wrong', async () => {
    const response = await send({ why: 3, extra: 'x' });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: 'invalid_fields',
      missing: [],
      unexpected: ['extra'],
      tooLong: [],
      notString: ['why'],
    });
  });

  it('answers 400 for a body that is not JSON', async () => {
    const response = await t.app.request('/email/beta', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: 'why=Fun',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(((await response.json()) as { missing: string[] }).missing, ['why']);
  });

  it('answers 422 when the person has no verified email the template needs', async () => {
    t.store.emailTemplates.delete('beta' as TemplateKey);
    saveTemplate({ to: { addresses: [], signedInUser: true } });
    const bob = signIn(t, { name: 'Bob' });
    const response = await send({ why: 'Fun' }, 'beta', tokenFor(client, bob.user.id));
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'missing_user_field', field: 'user.email' });
  });

  it('answers 422 when the template uses a username the person has not picked', async () => {
    t.store.emailTemplates.delete('beta' as TemplateKey);
    saveTemplate({ body: '{{user.username}}' });
    const response = await send({});
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: 'missing_user_field',
      field: 'user.username',
    });
  });

  it('sends to the signed-in person, with replies going to them', async () => {
    t.store.emailTemplates.delete('beta' as TemplateKey);
    saveTemplate({
      subject: 'Hi',
      body: 'From {{user.email}}',
      to: { addresses: ['andrew@example.com'], signedInUser: true },
      replyToSignedInUser: true,
    });
    assert.equal((await send({})).status, 202);
    assert.deepEqual(
      mailer.sent.map(({ to, replyTo, text }) => ({ to, replyTo, text })),
      [
        { to: 'andrew@example.com', replyTo: 'ada@example.com', text: 'From ada@example.com' },
        { to: 'ada@example.com', replyTo: 'ada@example.com', text: 'From ada@example.com' },
      ],
    );
  });

  it('escapes values in the HTML and keeps line breaks out of the subject', async () => {
    await send({ why: '<script>x</script>\r\nBcc: eve@example.com' });
    const [message] = mailer.sent;
    assert.equal(message?.subject, 'Beta: Ada <script>x</script> Bcc: eve@example.com');
    assert.match(message?.html ?? '', /Why: &lt;script&gt;x&lt;\/script&gt;<br>/);
    assert.doesNotMatch(message?.html ?? '', /<script>/);
  });

  it('allows one send a minute and five an hour per person and template, then answers 429', async () => {
    assert.equal((await send()).status, 202);
    const tooSoon = await send();
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.headers.get('retry-after'), '60');
    assert.deepEqual(await tooSoon.json(), { error: 'rate_limited', retryAfter: 60 });
    for (let i = 0; i < 4; i++) {
      t.clock.advance(60_000);
      assert.equal((await send()).status, 202);
    }
    t.clock.advance(60_000);
    const overHour = await send();
    assert.equal(overHour.status, 429);
    assert.equal(overHour.headers.get('retry-after'), String(60 * 60 - 5 * 60));
  });

  it('answers 502 when the mail is not sent, and does not count the send', async () => {
    mailer.failing = true;
    const failed = await send();
    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), { error: 'mail_failed' });
    mailer.failing = false;
    assert.equal((await send()).status, 202);
  });
});

describe('a template that adds the sender to a group', () => {
  it('adds them once it is sent, and again is fine', async () => {
    const members = addSenderToBeta();
    assert.equal((await send()).status, 202);
    assert.deepEqual(members(), [ada.user.id]);
    t.clock.advance(60_000);
    assert.equal((await send()).status, 202);
    assert.deepEqual(members(), [ada.user.id]);
  });

  it('adds no one when the app may not send it (403)', async () => {
    const members = addSenderToBeta();
    const response = await send({ why: 'Fun' }, 'beta', tokenFor(registerClient(t, 'public')));
    assert.equal(response.status, 403);
    assert.deepEqual(members(), []);
  });

  it('adds no one when the fields are wrong (400)', async () => {
    const members = addSenderToBeta();
    assert.equal((await send({})).status, 400);
    assert.deepEqual(members(), []);
  });

  it('adds no one when the person lacks a built-in field (422)', async () => {
    const members = addSenderToBeta({ body: '{{user.username}}' });
    assert.equal((await send({})).status, 422);
    assert.deepEqual(members(), []);
  });

  it('adds no one when the send is rate limited (429)', async () => {
    const members = addSenderToBeta();
    assert.equal((await send()).status, 202);
    t.store.groups.setFor(ada.user.id, []);
    assert.equal((await send()).status, 429);
    assert.deepEqual(members(), []);
  });

  it('adds no one when the mail is not sent (502)', async () => {
    const members = addSenderToBeta();
    mailer.failing = true;
    assert.equal((await send()).status, 502);
    assert.deepEqual(members(), []);
  });
});
