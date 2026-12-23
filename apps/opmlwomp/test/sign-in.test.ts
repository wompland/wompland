import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

import type { ClientDocument } from '@wompland/domain';
import { loadConfig } from '../src/config.ts';
import { createSignIn } from '../src/http/sign-in.ts';

const APP_URL = 'https://opml.wompland.com';

const newDatabase = () => join(mkdtempSync(join(tmpdir(), 'opmlwomp-')), 'opmlwomp.db');

// What was approved for it in /admin before it described itself. Anything else waits for an admin.
it('asks AuthWomp for what OpmlWomp needs, and nothing more', async () => {
  const signIn = createSignIn({
    signIn: {
      issuer: 'https://auth.wompland.com',
      clientId: 'opmlwomp',
      clientSecret: 'secret',
      appUrl: APP_URL,
      sessionSecret: 'a session secret of at least 32 chars',
    },
    dbPath: newDatabase(),
    sharingWomps: [],
    listUsingWomps: [],
  });
  const response = await signIn?.routes.request('/auth/client.json');
  const { jwks: _, ...document } = (await response?.json()) as ClientDocument;
  assert.deepEqual(document, {
    client_id: 'opmlwomp',
    client_name: 'OpmlWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    scope: 'openid profile email',
    wompland_api: 'opmlwomp',
  });
});

it('needs only two addresses, and stays the same womp after a restart', async () => {
  const issuer = 'https://auth.wompland.com';
  const clientId = `${APP_URL}/auth/client.json`;
  const config = {
    signIn: { issuer, clientId, appUrl: APP_URL },
    dbPath: newDatabase(),
    sharingWomps: [],
    listUsingWomps: [],
  };
  const read = async () => {
    const response = await createSignIn(config)?.routes.request('/auth/client.json');
    return (await response?.json()) as ClientDocument;
  };
  const document = await read();
  assert.equal(document.client_id, clientId);
  assert.equal(document.jwks?.keys.length, 1);
  assert.deepEqual(await read(), document);
});

it('asks to tell RiverWomp of changes, and where lists are used, when those womps are in the settings', async () => {
  const { sharingWomps, listUsingWomps } = loadConfig({
    OPMLWOMP_OPEN: '1',
    RIVERWOMP_URL: 'https://river.wompland.com',
    RIVERWOMP_CLIENT_ID: 'riverwomp',
    READERWOMP_URL: 'https://reader.wompland.com',
  });
  const signIn = createSignIn({
    signIn: { issuer: 'https://auth.wompland.com', clientId: 'opmlwomp', appUrl: APP_URL },
    dbPath: newDatabase(),
    sharingWomps,
    listUsingWomps,
  });
  const response = await signIn?.routes.request('/auth/client.json');
  const { scope } = (await response?.json()) as ClientDocument;
  assert.equal(
    scope,
    'openid profile email riverwomp.list-uses.read readerwomp.list-uses.read riverwomp.lists.notify',
  );
});

it('refuses RiverWomp’s client id without its address', () => {
  assert.throws(
    () => loadConfig({ OPMLWOMP_OPEN: '1', RIVERWOMP_CLIENT_ID: 'riverwomp' }),
    /needs RIVERWOMP_URL/,
  );
});
