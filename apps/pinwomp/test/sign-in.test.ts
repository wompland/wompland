import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import type { ClientDocument } from '@wompland/domain';

import { createSignIn } from '../src/http/sign-in.ts';

const APP_URL = 'https://pin.wompland.com';

// An admin approves this in AuthWomp. Anything more waits for an admin again.
it('asks AuthWomp for what PinWomp needs, and nothing more', async () => {
  const clientId = `${APP_URL}/auth/client.json`;
  const signIn = createSignIn({
    signIn: { issuer: 'https://auth.wompland.com', clientId, appUrl: APP_URL },
    dbPath: join(mkdtempSync(join(tmpdir(), 'pinwomp-')), 'pinwomp.db'),
  });
  const response = await signIn?.routes.request('/auth/client.json');
  const { jwks, ...document } = (await response?.json()) as ClientDocument;
  assert.equal(jwks?.keys.length, 1);
  assert.deepEqual(document, {
    client_id: clientId,
    client_name: 'PinWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    scope: 'openid profile email',
    wompland_api: 'pinwomp',
  });
});
