import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClientDocument } from '@wompland/domain';
import { expect, it } from 'vitest';

import { createSignIn } from '../src/http/sign-in.ts';

const APP_URL = 'https://river.wompland.com';

const newDatabase = () => join(mkdtempSync(join(tmpdir(), 'riverwomp-')), 'riverwomp.db');

it('asks AuthWomp for what RiverWomp needs, and nothing more', async () => {
  const signIn = createSignIn({
    signIn: {
      issuer: 'https://auth.wompland.com',
      clientId: 'riverwomp',
      clientSecret: 'secret',
      appUrl: APP_URL,
      sessionSecret: 'a session secret of at least 32 chars',
    },
    dbPath: newDatabase(),
    listWomps: [
      { name: 'OpmlWomp', url: 'https://opml.wompland.com', scope: 'opmlwomp.titles.read' },
      { name: 'TubeWomp', url: 'https://tube.wompland.com', scope: 'tubewomp.titles.read' },
    ],
    opmlWompOrigin: 'https://opml.wompland.com',
  });
  const response = await signIn?.routes.request('/auth/client.json');
  const { jwks: _, ...document } = (await response?.json()) as ClientDocument;
  expect(document).toEqual({
    client_id: 'riverwomp',
    client_name: 'RiverWomp',
    client_uri: `${APP_URL}/`,
    logo_uri: `${APP_URL}/favicon.svg`,
    redirect_uris: [`${APP_URL}/auth/callback`],
    wompland_api: 'riverwomp',
    scope:
      'openid profile email opmlwomp.titles.read tubewomp.titles.read opmlwomp.shared-lists.read',
  });
});

it('needs only two addresses, and stays the same womp after a restart', async () => {
  const issuer = 'https://auth.wompland.com';
  const clientId = `${APP_URL}/auth/client.json`;
  const signIn = { issuer, clientId, appUrl: APP_URL };
  const config = { signIn, listWomps: [], opmlWompOrigin: undefined, dbPath: newDatabase() };
  const read = async () => {
    const response = await createSignIn(config)?.routes.request('/auth/client.json');
    return (await response?.json()) as ClientDocument;
  };
  const document = await read();
  expect(document.client_id).toBe(clientId);
  expect(document.jwks?.keys).toHaveLength(1);
  expect(await read()).toEqual(document);
});
