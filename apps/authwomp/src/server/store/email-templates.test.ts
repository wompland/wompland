import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { EmailTemplate, TemplateKey } from '../../core/email-template.ts';
import type { ClientId, UserId } from '../../core/ids.ts';
import { TestClock } from '../testing.ts';
import { Store } from './store.ts';
import { TEMPLATE_SEND_MEMORY_MS } from './template-sends.ts';

let clock: TestClock;
let store: Store;
let adminId: UserId;

beforeEach(() => {
  clock = new TestClock();
  store = new Store(':memory:', clock.now);
  adminId = store.accounts.create({ name: 'Admin', isAdmin: true }).id;
});

afterEach(() => store.close());

function addClient(): ClientId {
  return store.clients.create({
    name: 'Home',
    redirectUris: ['https://home.example/cb'],
    authentication: { kind: 'public' },
    mayAskFor: [],
    mayConnect: false,
    isPartOfWompLand: false,
    access: { kind: 'everyone' },
    createdBy: adminId,
  }).id;
}

function template(overrides: Partial<EmailTemplate> = {}): EmailTemplate {
  return {
    key: 'beta' as TemplateKey,
    subject: 'Hi',
    body: 'Why: {{why}}',
    to: { addresses: ['andrew@example.com'], signedInUser: true },
    replyToSignedInUser: true,
    allowedClientIds: [],
    ...overrides,
  };
}

describe('EmailTemplateStore', () => {
  it('keeps a template with the apps that may send it', () => {
    const saved = template({ allowedClientIds: [addClient()] });
    store.emailTemplates.create(saved, adminId);
    assert.deepEqual(store.emailTemplates.find('beta'), saved);
    assert.deepEqual(store.emailTemplates.list(), [saved]);
  });

  it('gives a template a new key with its apps', () => {
    const clientId = addClient();
    store.emailTemplates.create(template({ allowedClientIds: [clientId] }), adminId);
    const renamed = template({ key: 'beta-2' as TemplateKey, allowedClientIds: [clientId] });
    store.emailTemplates.update('beta' as TemplateKey, renamed);
    assert.equal(store.emailTemplates.find('beta'), undefined);
    assert.deepEqual(store.emailTemplates.find('beta-2'), renamed);
  });

  it('forgets a deleted app, and keeps the template', () => {
    const clientId = addClient();
    store.emailTemplates.create(template({ allowedClientIds: [clientId] }), adminId);
    store.clients.delete(clientId);
    assert.deepEqual(store.emailTemplates.get('beta').allowedClientIds, []);
  });

  it('keeps the group a sender joins, and clears it when the group is deleted', () => {
    const beta = store.groups.create('Beta');
    store.emailTemplates.create(template({ addSenderTo: beta.id }), adminId);
    assert.equal(store.emailTemplates.get('beta').addSenderTo, beta.id);
    store.groups.delete(beta.id);
    assert.deepEqual(store.emailTemplates.get('beta'), template());
  });

  it('deletes a template', () => {
    store.emailTemplates.create(template(), adminId);
    store.emailTemplates.delete('beta' as TemplateKey);
    assert.deepEqual(store.emailTemplates.list(), []);
  });
});

describe('TemplateSendStore', () => {
  const sender = { userId: 'u1' as UserId, key: 'beta' as TemplateKey };

  it('tells when a person sent a template, for an hour', () => {
    const first = clock.now();
    store.templateSends.record(sender);
    store.templateSends.record({ ...sender, key: 'other' as TemplateKey });
    clock.advance(60_000);
    store.templateSends.record(sender);
    assert.deepEqual(store.templateSends.sentWithin(sender, TEMPLATE_SEND_MEMORY_MS), [
      first,
      first + 60_000,
    ]);
    assert.deepEqual(store.templateSends.sentWithin(sender, 30_000), [first + 60_000]);
    clock.advance(TEMPLATE_SEND_MEMORY_MS);
    assert.deepEqual(store.templateSends.sentWithin(sender, TEMPLATE_SEND_MEMORY_MS), []);
  });

  it('forgets a send', () => {
    store.templateSends.forget(store.templateSends.record(sender));
    assert.deepEqual(store.templateSends.sentWithin(sender, TEMPLATE_SEND_MEMORY_MS), []);
  });
});

describe('a database from before email templates', () => {
  it('opens with the template tables added', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE clients (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL, secret_hash TEXT, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL)`);
    old.exec(`INSERT INTO clients VALUES ('c1', 'Home', '["https://home.example/cb"]', NULL,
      'u1', 'now')`);
    old.close();
    const reopened = new Store(path);
    const saved = template({ allowedClientIds: ['c1' as ClientId] });
    reopened.emailTemplates.create(saved, adminId);
    assert.deepEqual(reopened.emailTemplates.get('beta'), saved);
    reopened.close();
  });
});

describe('a database from before templates could add the sender to a group', () => {
  it('opens with the column added, cleared when its group is deleted', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE email_templates (key TEXT PRIMARY KEY, subject TEXT NOT NULL,
      body TEXT NOT NULL, to_addresses TEXT NOT NULL, to_signed_in_user INTEGER NOT NULL,
      reply_to_signed_in_user INTEGER NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL)`);
    old.exec(`INSERT INTO email_templates VALUES ('old', 'Hi', 'Body', '["a@example.com"]', 0, 0,
      'u1', 'now')`);
    old.close();
    const reopened = new Store(path);
    assert.equal(reopened.emailTemplates.get('old').addSenderTo, undefined);
    const beta = reopened.groups.create('Beta');
    reopened.emailTemplates.create(template({ addSenderTo: beta.id }), adminId);
    reopened.groups.delete(beta.id);
    assert.equal(reopened.emailTemplates.get('beta').addSenderTo, undefined);
    reopened.close();
  });
});
