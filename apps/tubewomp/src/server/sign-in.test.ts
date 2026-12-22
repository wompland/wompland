import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import type { ClientDocument } from '@wompland/domain';
import { createSignIn } from './sign-in.ts';

const APP_URL = 'https://tube.wompland.com';

const newDatabase = () => join(mkdtempSync(join(tmpdir(), 'tubewomp-')), 'tubewomp.db');

// What was approved for it in /admin before it described itself. Anything else waits for an admin.
it('asks AuthWomp for what TubeWomp needs, and nothing more', async () => {
  const signIn = createSignIn({
    signIn: {
      issuer: 'https://auth.wompland.com',
      clientId: 'tubewomp',
      clientSecret: 'secret',
      appUrl: APP_URL,
      sessionSecret: 'a session secret of at least 32 chars',
    },
    databasePath: newDatabase(),
  });
  const response = await signIn?.routes.request('/auth/client.json');
  const { jwks: _, ...document } = (await response?.json()) as ClientDocument;
  assert.deepEqual(document, {
    client_id: 'tubewomp',
    client_name: 'TubeWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    scope: 'openid profile email',
    wompland_api: 'tubewomp',
  });
});

it('needs only two addresses, and stays the same womp after a restart', async () => {
  const issuer = 'https://auth.wompland.com';
  const clientId = `${APP_URL}/auth/client.json`;
  const config = { signIn: { issuer, clientId, appUrl: APP_URL }, databasePath: newDatabase() };
  const read = async () => {
    const response = await createSignIn(config)?.routes.request('/auth/client.json');
    return (await response?.json()) as ClientDocument;
  };
  const document = await read();
  assert.equal(document.client_id, clientId);
  assert.equal(document.jwks?.keys.length, 1);
  assert.deepEqual(await read(), document);
});
