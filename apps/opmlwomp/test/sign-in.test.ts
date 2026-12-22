import assert from 'node:assert/strict';
import { it } from 'node:test';

import { createSignIn } from '../src/http/sign-in.ts';

const APP_URL = 'https://opml.wompland.com';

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
  });
  const response = await signIn?.routes.request('/auth/client.json');
  assert.deepEqual(await response?.json(), {
    client_id: 'opmlwomp',
    client_name: 'OpmlWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    scope: 'openid profile email',
    wompland_api: 'opmlwomp',
  });
});
