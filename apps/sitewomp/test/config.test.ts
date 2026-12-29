import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import type { ClientDocument } from '@wompland/domain';
import { loadConfig } from '../src/config.ts';
import { createSignIn, mailCaller } from '../src/http/sign-in.ts';
import { parseSiteConfig } from '../src/site-config.ts';
import { parseRepository } from '../src/site.ts';

const env = {
  OIDC_ISSUER: 'https://auth.wompland.com',
  APP_URL: 'https://site.wompland.com',
  SITES_URL: 'https://womp.land',
  BUILDER_URL: 'http://builder:8795',
};

describe('the settings', () => {
  it('say which one is missing or wrong', () => {
    assert.throws(() => loadConfig({}), /OIDC_ISSUER/);
    assert.throws(() => loadConfig({ ...env, SITES_URL: '' }), /SITES_URL/);
    assert.throws(() => loadConfig({ ...env, BUILDER_URL: 'builder' }), /BUILDER_URL/);
    assert.throws(() => loadConfig({ ...env, PORT: 'x' }), /PORT/);
    assert.equal(loadConfig(env).sitesUrl, 'https://womp.land');
  });

  it('keep sites off the domain where people sign in', () => {
    for (const SITES_URL of [
      'https://site.wompland.com',
      'https://wompland.com',
      'https://x.site.wompland.com',
    ]) {
      assert.throws(() => loadConfig({ ...env, SITES_URL }), /another domain/);
    }
  });
});

it('tells AuthWomp what SiteWomp is', async () => {
  const SITEWOMP_DATA = mkdtempSync(join(tmpdir(), 'sitewomp-'));
  const { routes } = createSignIn(loadConfig({ ...env, SITEWOMP_DATA }));
  const { jwks, ...rest } = (await (
    await routes.request('/auth/client.json')
  ).json()) as ClientDocument;
  assert.equal(jwks?.keys.length, 1);
  assert.deepEqual(rest, {
    client_id: `${env.APP_URL}/auth/client.json`,
    client_name: 'SiteWomp',
    client_uri: `${env.APP_URL}/`,
    logo_uri: `${env.APP_URL}/favicon.svg`,
    redirect_uris: [`${env.APP_URL}/auth/callback`],
    scope: 'openid profile email authwomp.people.email',
    wompland_api: 'sitewomp',
  });
});

it('starts with a provider whose address has a path', () => {
  const SITEWOMP_DATA = mkdtempSync(join(tmpdir(), 'sitewomp-'));
  const config = loadConfig({ ...env, SITEWOMP_DATA, OIDC_ISSUER: 'https://id.example/realm' });
  assert.doesNotThrow(() => mailCaller(createSignIn(config), config.signIn.issuer));
});

describe('wompland.json', () => {
  it('gives each collection a folder of its own', () => {
    const [one, two] = ['notes', 'essays'].map((folder) => ({ type: 'posts', folder }));
    const config = { build: 'x', output: '_site' };
    const collections = (all: object) =>
      parseSiteConfig(JSON.stringify({ ...config, collections: all }));
    assert.ok(collections({ one, two }));
    assert.throws(() => collections({ one, two: one }), /two have the same one/);
  });

  it('names an output inside the site', () => {
    const outputOf = (output: string) => parseSiteConfig(JSON.stringify({ build: 'x', output }));
    assert.equal(outputOf('out/site').output, 'out/site');
    for (const output of ['', '.', '..', '/data', '../x', 'a/../..', '.git', 'node_modules/x']) {
      assert.throws(() => outputOf(output), /output/, output);
    }
  });
});

describe('the address of a repository', () => {
  it('is read as GitHub shows it', () => {
    const expected = { owner: 'ada', name: 'ada.example' };
    for (const text of [
      'https://github.com/ada/ada.example',
      ' https://github.com/ada/ada.example.git ',
      'https://github.com/ada/ada.example/',
      'git@github.com:ada/ada.example.git',
    ]) {
      assert.deepEqual(parseRepository(text), expected);
    }
  });
});
