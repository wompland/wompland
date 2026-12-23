import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

import type { ClientDocument } from '@wompland/domain';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/db/store.ts';
import { createSignIn } from '../src/http/sign-in.ts';

const env = {
  OIDC_ISSUER: 'https://auth.wompland.com',
  APP_URL: 'https://reader.wompland.com',
  OPMLWOMP_URL: 'https://opml.wompland.com',
  RIVERWOMP_URL: 'https://river.wompland.com/',
};

it('tells AuthWomp what ReaderWomp is and asks for, and stays the same womp after a restart', async () => {
  const READERWOMP_DB = join(mkdtempSync(join(tmpdir(), 'readerwomp-')), 'readerwomp.db');
  const read = async () => {
    const config = loadConfig({ ...env, READERWOMP_DB });
    const store = new Store(config.dbPath);
    const response = await createSignIn(config, store).routes.request('/auth/client.json');
    store.close();
    return (await response.json()) as ClientDocument;
  };
  const document = await read();
  const { jwks, ...rest } = document;
  assert.equal(jwks?.keys.length, 1);
  assert.deepEqual(rest, {
    client_id: `${env.APP_URL}/auth/client.json`,
    client_name: 'ReaderWomp',
    client_uri: `${env.APP_URL}/`,
    logo_uri: `${env.APP_URL}/favicon.svg`,
    redirect_uris: [`${env.APP_URL}/auth/callback`],
    scope: [
      'openid profile email',
      'opmlwomp.lists.read opmlwomp.lists.write opmlwomp.lists.share',
      'riverwomp.rivers.read riverwomp.rivers.write',
      'offline_access',
    ].join(' '),
    wompland_api: 'readerwomp',
  });
  assert.deepEqual(await read(), document);
});

it('does not start without AuthWomp, OpmlWomp and RiverWomp, and says which one is missing', () => {
  assert.throws(() => loadConfig({}), /OIDC_ISSUER/);
  assert.throws(() => loadConfig({ ...env, OPMLWOMP_URL: '' }), /OPMLWOMP_URL/);
  assert.throws(() => loadConfig({ ...env, RIVERWOMP_URL: '' }), /RIVERWOMP_URL/);
  assert.equal(loadConfig(env).riverWompUrl, 'https://river.wompland.com');
});
