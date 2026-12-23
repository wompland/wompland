import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ClientDocument } from '@wompland/domain';
import type { OidcClientOptions } from './oidc-client.ts';
import { OidcClient } from './oidc-client.ts';
import { configOf, OPML_WOMP, RIVER_WOMP, RIVER_WOMP_ID, WOMP_SCOPES } from './testing.ts';

const riverWomp: OidcClientOptions = {
  config: configOf(RIVER_WOMP, RIVER_WOMP_ID),
  cookiePrefix: 'riverwomp',
  silentSignIn: true,
  app: { name: 'RiverWomp', logoPath: '/favicon.svg' },
  wompScopes: ['opmlwomp.titles.read'],
};

/** A page load, which silent sign-in would redirect. */
const PAGE_LOAD = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

async function publishedBy(options: OidcClientOptions): Promise<ClientDocument> {
  const { routes } = new OidcClient(options);
  const response = await routes.request('/auth/client.json', { headers: PAGE_LOAD });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  return (await response.json()) as ClientDocument;
}

describe('the document a womp publishes for AuthWomp', () => {
  it('says who the womp is and what it asks for, and no secret', async () => {
    assert.deepEqual(await publishedBy(riverWomp), {
      client_id: RIVER_WOMP_ID,
      client_name: 'RiverWomp',
      client_uri: `${RIVER_WOMP}/`,
      logo_uri: `${RIVER_WOMP}/favicon.svg`,
      redirect_uris: [`${RIVER_WOMP}/auth/callback`],
      scope: 'openid profile email opmlwomp.titles.read',
    });
  });

  it('has the public half of each of its keys', async () => {
    const key = { kty: 'EC', crv: 'P-256', x: 'x1', y: 'y1', kid: 'k1' } as const;
    const config = { ...riverWomp.config, clientKeys: [{ ...key, d: 'the private half' }] };
    assert.deepEqual((await publishedBy({ ...riverWomp, config })).jwks, {
      keys: [{ ...key, alg: 'ES256', use: 'sig' }],
    });
  });

  it('names scopes of the app itself, lasting connections and the API when it has them', async () => {
    const document = await publishedBy({
      ...riverWomp,
      app: { name: 'OpmlWomp', api: 'opmlwomp' },
      appScopes: ['opmlwomp.shared-lists.read'],
      connectionScopes: ['opmlwomp.lists.read'],
    });
    assert.equal(
      document.scope,
      'openid profile email opmlwomp.titles.read opmlwomp.lists.read opmlwomp.shared-lists.read offline_access',
    );
    assert.equal(document.wompland_api, 'opmlwomp');
    assert.equal(document.logo_uri, undefined);
  });

  it('is not there when the womp does not say what it is', async () => {
    const { config, cookiePrefix } = riverWomp;
    const { routes } = new OidcClient({ config, cookiePrefix });
    assert.equal((await routes.request('/auth/client.json')).status, 404);
  });

  it('asks for the scopes that a sign-in asks for, and a sign-in for no others', async () => {
    const provider = 'https://auth.example';
    const client = new OidcClient({
      ...riverWomp,
      appScopes: ['opmlwomp.shared-lists.read'],
      fetch: () =>
        Promise.resolve(
          Response.json({
            issuer: provider,
            authorization_endpoint: `${provider}/authorize`,
            token_endpoint: `${provider}/token`,
            jwks_uri: `${provider}/jwks`,
            scopes_supported: WOMP_SCOPES,
          }),
        ),
    });
    const response = await client.routes.request('/auth/login');
    const { searchParams } = new URL(response.headers.get('location') ?? '');
    assert.equal(searchParams.get('scope'), 'openid profile email opmlwomp.titles.read');
  });
});

describe('a scope that the options do not declare', () => {
  const client = new OidcClient(riverWomp);

  it('cannot be used to call another womp', () => {
    const opmlWomp = client.destination(OPML_WOMP);
    const grant = { refreshToken: 'refresh-ada' };
    assert.throws(() => opmlWomp.forPerson(grant, 'tubewomp.titles.read'), /wompScopes/);
    assert.throws(() => opmlWomp.asApp('opmlwomp.shared-lists.read'), /appScopes/);
  });

  it('cannot protect a route of a womp that says what it is', () => {
    assert.throws(() => client.requirePersonToken('opmlwomp.titles.read'), /API/);
    const tubeWomp = new OidcClient({ ...riverWomp, app: { name: 'TubeWomp', api: 'tubewomp' } });
    assert.throws(() => tubeWomp.requireAppToken('opmlwomp.shared-lists.read'), /API/);
    assert.ok(tubeWomp.requirePersonToken('tubewomp.titles.read'));
  });
});
