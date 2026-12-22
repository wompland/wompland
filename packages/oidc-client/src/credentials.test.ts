import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';
import type { OidcConfig } from './config.ts';
import type { Proof } from './credentials.ts';
import { Credentials } from './credentials.ts';
import type { ClientKey } from './own-secrets.ts';
import { addKey, publicHalf, withOwnSecrets } from './own-secrets.ts';
import { configOf, ISSUER, RIVER_WOMP, RIVER_WOMP_ID } from './testing.ts';

const NOW = Date.parse('2026-12-01T00:00:00Z') / 1000;

let folder: string;
let next: ClientKey;
let current: ClientKey;
/** The `kid` of the key that the provider takes, or 'secret'. */
let approved: string;
/** What the womp tried, in order. */
let tried: string[];

before(() => {
  folder = mkdtempSync(join(tmpdir(), 'credentials-'));
  const file = join(folder, 'keys.json');
  withOwnSecrets(configOf(RIVER_WOMP, RIVER_WOMP_ID), file);
  addKey(file);
  [next, current] = withOwnSecrets(configOf(RIVER_WOMP, RIVER_WOMP_ID), file).clientKeys as [
    ClientKey,
    ClientKey,
  ];
});

after(() => rmSync(folder, { recursive: true }));

beforeEach(() => {
  tried = [];
});

const takesKeys = () => Promise.resolve(true);
const takesNoKeys = () => Promise.resolve(false);

function credentials(options: { hasSecret: boolean }): Credentials {
  const { clientSecret, ...rest } = configOf(RIVER_WOMP, RIVER_WOMP_ID);
  const config: OidcConfig = { ...rest, clientKeys: [next, current] };
  if (options.hasSecret && clientSecret !== undefined) config.clientSecret = clientSecret;
  return new Credentials(config, () => NOW);
}

function provider({ headers, form }: Proof): Promise<Response> {
  const used =
    headers?.['authorization'] === undefined
      ? (decodeProtectedHeader(form?.['client_assertion'] ?? '').kid ?? '')
      : 'secret';
  tried.push(used);
  return Promise.resolve(
    used === approved
      ? Response.json({ ok: true })
      : Response.json({ error: 'invalid_client' }, { status: 401 }),
  );
}

describe('how a womp proves itself', () => {
  it('uses its secret, and nothing else, while the provider takes it', async () => {
    approved = 'secret';
    assert.equal((await credentials({ hasSecret: true }).send(takesKeys, provider)).status, 200);
    assert.deepEqual(tried, ['secret']);
  });

  it('goes over to its key once the secret has ended, and stays with it', async () => {
    const mine = credentials({ hasSecret: true });
    approved = current.kid;
    assert.equal((await mine.send(takesKeys, provider)).status, 200);
    assert.deepEqual(tried, ['secret', next.kid, current.kid]);
    tried = [];
    await mine.send(takesKeys, provider);
    assert.deepEqual(tried, [current.kid]);
  });

  it('goes on with the old key until the next one is approved', async () => {
    const mine = credentials({ hasSecret: false });
    approved = current.kid;
    assert.equal((await mine.send(takesKeys, provider)).status, 200);
    approved = next.kid;
    assert.equal((await mine.send(takesKeys, provider)).status, 200);
  });

  it('hands on a refusal that is not about the womp', async () => {
    const response = await credentials({ hasSecret: true }).send(takesKeys, () => {
      tried.push('any');
      return Promise.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    });
    assert.deepEqual(await response.json(), { error: 'invalid_grant' });
    assert.equal(tried.length, 1);
  });

  it('never shows a key to a provider that takes none', async () => {
    approved = 'none';
    assert.equal((await credentials({ hasSecret: true }).send(takesNoKeys, provider)).status, 401);
    assert.deepEqual(tried, ['secret']);
    await assert.rejects(
      credentials({ hasSecret: false }).send(takesNoKeys, provider),
      /takes no keys/,
    );
  });

  it('signs a short statement for this provider alone', async () => {
    let assertion = '';
    await credentials({ hasSecret: false }).send(takesKeys, ({ form }) => {
      assertion = form?.['client_assertion'] ?? '';
      return Promise.resolve(Response.json({}));
    });
    const { payload } = await jwtVerify(assertion, await importJWK(publicHalf(next)), {
      issuer: RIVER_WOMP_ID,
      subject: RIVER_WOMP_ID,
      audience: ISSUER,
      currentDate: new Date(NOW * 1000),
    });
    assert.equal(payload.exp, NOW + 60);
    assert.ok(payload.jti);
  });
});
