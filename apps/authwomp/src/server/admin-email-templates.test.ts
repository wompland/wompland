import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders, registerClient, signIn } from './testing.ts';

let t: TestApp;
let admin: SignedIn;
let client: Client;

beforeEach(async () => {
  t = await createTestApp({ mailer: new FakeMailer() });
  admin = signIn(t, { name: 'Admin', isAdmin: true });
  client = registerClient(t, 'public');
});

const BETA = {
  key: 'beta-application',
  subject: 'Beta: {{user.name}}',
  body: 'Womps: {{womps}}\nWhy: {{why}}',
  to_addresses: 'andrew@example.com',
  reply_to_signed_in_user: 'on',
};

async function post(path: string, form: Record<string, string>, cookie = admin.cookie) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
}

async function page(path: string): Promise<string> {
  return (await t.app.request(path, { headers: { cookie: admin.cookie } })).text();
}

describe('/admin/email-templates', () => {
  it('is for admins only', async () => {
    const bob = signIn(t, { name: 'Bob' });
    assert.equal((await post('/admin/email-templates', BETA, bob.cookie)).status, 403);
    assert.deepEqual(t.store.emailTemplates.list(), []);
  });

  it('adds a template with the apps that may send it', async () => {
    const response = await post('/admin/email-templates', { ...BETA, clients: client.id });
    assert.equal(response.status, 302);
    assert.deepEqual(t.store.emailTemplates.get('beta-application'), {
      key: 'beta-application',
      subject: 'Beta: {{user.name}}',
      body: 'Womps: {{womps}}\nWhy: {{why}}',
      to: { addresses: ['andrew@example.com'], signedInUser: false },
      replyToSignedInUser: true,
      allowedClientIds: [client.id],
    });
    assert.match(await page('/admin'), /beta-application/);
  });

  it('offers the groups a sender can be added to, with none chosen by default', async () => {
    const form = await page('/admin/email-templates/new');
    assert.match(form, /After sending, add the sender to group/);
    assert.match(form, /<option value="" selected>None<\/option>/);
    for (const { name } of t.store.groups.list())
      assert.match(form, new RegExp(`>\\s*${name}\\s*<`));
  });

  it('saves the group a sender joins, and clears it when the group is deleted', async () => {
    const beta = t.store.groups.create('Beta');
    await post('/admin/email-templates', { ...BETA, add_sender_to: beta.id });
    assert.equal(t.store.emailTemplates.get('beta-application').addSenderTo, beta.id);
    assert.match(
      await page('/admin/email-templates/beta-application'),
      new RegExp(`<option value="${beta.id}" selected>`),
    );
    await post(`/admin/groups/${beta.id}/delete`, {});
    assert.equal(t.store.emailTemplates.get('beta-application').addSenderTo, undefined);
    assert.match(
      await page('/admin/email-templates/beta-application'),
      /<option value="" selected>None<\/option>/,
    );
  });

  it('saves no group for a group deleted while the form was open', async () => {
    await post('/admin/email-templates', { ...BETA, add_sender_to: 'deleted-meanwhile' });
    assert.equal(t.store.emailTemplates.get('beta-application').addSenderTo, undefined);
  });

  it('shows the fields apps must send', async () => {
    await post('/admin/email-templates', BETA);
    const form = await page('/admin/email-templates/beta-application');
    assert.match(form, /Fields apps must send[\s\S]*womps[\s\S]*why/);
  });

  it('edits a template, including its key', async () => {
    await post('/admin/email-templates', { ...BETA, clients: client.id });
    const response = await post('/admin/email-templates/beta-application', {
      ...BETA,
      key: 'beta',
      to_addresses: '',
      to_signed_in_user: 'on',
    });
    assert.equal(response.status, 302);
    assert.equal(t.store.emailTemplates.find('beta-application'), undefined);
    const edited = t.store.emailTemplates.get('beta');
    assert.deepEqual(edited.to, { addresses: [], signedInUser: true });
    assert.deepEqual(edited.allowedClientIds, []);
  });

  it('deletes a template', async () => {
    await post('/admin/email-templates', BETA);
    assert.equal((await post('/admin/email-templates/beta-application/delete', {})).status, 302);
    assert.deepEqual(t.store.emailTemplates.list(), []);
  });

  const refusals: [string, Record<string, string>, RegExp][] = [
    ['a bad key', { key: 'Beta!' }, /The key must start with a lowercase letter/],
    ['no recipient', { to_addresses: '' }, /Add an address to send to/],
    [
      'an unknown built-in',
      { body: '{{user.phone}}' },
      /\{\{user\.phone\}\} is not a built-in field/,
    ],
  ];
  for (const [what, change, message] of refusals) {
    it(`refuses ${what}, and keeps what was typed`, async () => {
      const response = await post('/admin/email-templates', { ...BETA, ...change });
      assert.equal(response.status, 400);
      const form = await response.text();
      assert.match(form, message);
      assert.match(form, /Beta: \{\{user\.name\}\}/);
      assert.deepEqual(t.store.emailTemplates.list(), []);
    });
  }

  it('refuses a key another template has', async () => {
    await post('/admin/email-templates', BETA);
    await post('/admin/email-templates', { ...BETA, key: 'other' });
    const response = await post('/admin/email-templates/other', BETA);
    assert.equal(response.status, 400);
    assert.match(await response.text(), /A template with the key beta-application already exists/);
  });

  it('warns when no mailer is configured', async () => {
    assert.doesNotMatch(await page('/admin/email-templates/new'), /No mailer is configured/);
    t = await createTestApp();
    admin = signIn(t, { name: 'Admin', isAdmin: true });
    assert.match(await page('/admin'), /No mailer is configured/);
    assert.match(await page('/admin/email-templates/new'), /No mailer is configured/);
  });

  it('forgets an app that is deleted, and keeps the template', async () => {
    await post('/admin/email-templates', { ...BETA, clients: client.id });
    await post(`/admin/clients/${client.id}/delete`, {});
    assert.deepEqual(t.store.emailTemplates.get('beta-application').allowedClientIds, []);
  });
});
