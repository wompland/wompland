import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { OidcConfig } from './config.ts';
import { withOwnSecrets } from './own-secrets.ts';
import { Provider } from './provider.ts';
import { configOf, ISSUER, RIVER_WOMP, RIVER_WOMP_ID } from './testing.ts';

let folder: string;
let config: OidcConfig;
/** What the provider says it takes, and what this womp has there. */
let server: { methods: string[]; approved: 'secret' | 'key' };
let discoveries: number;

before(() => {
  folder = mkdtempSync(join(tmpdir(), 'provider-'));
  config = withOwnSecrets(configOf(RIVER_WOMP, RIVER_WOMP_ID), join(folder, 'keys.json'));
});

after(() => rmSync(folder, { recursive: true }));

beforeEach(() => {
  server = { methods: ['client_secret_basic'], approved: 'secret' };
  discoveries = 0;
});

const serverFetch: typeof fetch = (input, init) => {
  if (input === `${ISSUER}/token`) {
    const used = new Headers(init?.headers).has('authorization') ? 'secret' : 'key';
    return Promise.resolve(
      used === server.approved
        ? Response.json({ error: 'invalid_grant' }, { status: 400 })
        : Response.json({ error: 'invalid_client' }, { status: 401 }),
    );
  }
  discoveries++;
  return Promise.resolve(
    Response.json({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      jwks_uri: `${ISSUER}/jwks`,
      token_endpoint_auth_methods_supported: server.methods,
    }),
  );
};

const providerFor = (womp: OidcConfig) => new Provider(womp, serverFetch, () => Date.now() / 1000);

/** The provider knows the womp when it goes on to look at the refresh token, and refuses that. */
const isKnown = async (provider: Provider) => (await provider.refresh('x')) === undefined;

describe('a provider that learns to take keys while the womp runs', () => {
  it('is given the key once the secret has ended', async () => {
    const provider = providerFor(config);
    assert.ok(await isKnown(provider));
    server = { methods: ['client_secret_basic', 'private_key_jwt'], approved: 'key' };
    assert.ok(await isKnown(provider));
  });

  it('is given the key of a womp that has no secret', async () => {
    const { clientSecret: _, ...withoutSecret } = config;
    const provider = providerFor(withoutSecret);
    await assert.rejects(provider.refresh('x'), /takes no keys/);
    server = { methods: ['private_key_jwt'], approved: 'key' };
    assert.ok(await isKnown(provider));
  });

  it('is not asked again what it takes while the secret works', async () => {
    const provider = providerFor(config);
    await provider.refresh('x');
    await provider.refresh('x');
    assert.equal(discoveries, 1);
  });
});
