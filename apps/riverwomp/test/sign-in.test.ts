import { expect, it } from 'vitest';

import { createSignIn } from '../src/http/sign-in.ts';

const APP_URL = 'https://river.wompland.com';

// What was approved for it in /admin before it described itself. Anything else waits for an admin.
it('asks AuthWomp for what RiverWomp needs, and nothing more', async () => {
  const signIn = createSignIn({
    signIn: {
      issuer: 'https://auth.wompland.com',
      clientId: 'riverwomp',
      clientSecret: 'secret',
      appUrl: APP_URL,
      sessionSecret: 'a session secret of at least 32 chars',
    },
    listWomps: [
      { name: 'OpmlWomp', url: 'https://opml.wompland.com', scope: 'opmlwomp.titles.read' },
      { name: 'TubeWomp', url: 'https://tube.wompland.com', scope: 'tubewomp.titles.read' },
    ],
  });
  const response = await signIn?.routes.request('/auth/client.json');
  expect(await response?.json()).toEqual({
    client_id: 'riverwomp',
    client_name: 'RiverWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    scope: 'openid profile email opmlwomp.titles.read tubewomp.titles.read',
  });
});
