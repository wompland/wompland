import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { JSONWebKeySet } from 'jose';
import { createLocalJWKSet, jwtVerify } from 'jose';
import type { Client } from '../core/client.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  ISSUER,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

const OPML = 'https://opml.example';
const TUBE = 'https://tube.example';

let t: TestApp;
let river: Client;
let opml: Client;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  opml = registerClient(t, 'confidential', {
    name: 'OpmlWomp',
    api: { destination: 'opmlwomp', address: OPML },
  });
  registerClient(t, 'confidential', {
    name: 'TubeWomp',
    api: { destination: 'tubewomp', address: TUBE },
  });
  river = registerClient(t, 'confidential', {
    name: 'RiverWomp',
    mayAskFor: ['opmlwomp.titles.read', 'opmlwomp.shared-lists.read'],
  });
  ada = signIn(t);
});

function settingsOf(client: Client) {
  const { id: _id, createdBy: _createdBy, createdAt: _createdAt, ...settings } = client;
  return settings;
}

interface TokenAnswer {
  status: number;
  body: Record<string, unknown>;
}

async function askForToken(form: [string, string][], client = river): Promise<TokenAnswer> {
  const credentials: [string, string][] = [['client_id', client.id]];
  if (client.authentication.kind === 'secret') credentials.push(['client_secret', CLIENT_SECRET]);
  const response = await t.app.request('/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([...credentials, ...form]),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function authorize(params: Record<string, string>, client = river): Promise<Response> {
  const query = new URLSearchParams({
    client_id: client.id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    ...params,
  });
  return Promise.resolve(
    t.app.request(`/authorize?${query.toString()}`, { headers: { cookie: ada.cookie } }),
  );
}

/** The tokens of a sign-in that asks for `scope`. */
async function signInFor(scope: string): Promise<Record<string, unknown>> {
  const response = await authorize({ scope });
  const code = new URL(response.headers.get('location') ?? '').searchParams.get('code');
  const { status, body } = await askForToken([
    ['grant_type', 'authorization_code'],
    ['code', code ?? assert.fail('no code')],
    ['redirect_uri', REDIRECT_URI],
    ['code_verifier', PKCE_VERIFIER],
  ]);
  assert.equal(status, 200);
  return body;
}

function forPerson(refreshToken: unknown, ...more: [string, string][]): [string, string][] {
  return [['grant_type', 'refresh_token'], ['refresh_token', String(refreshToken)], ...more];
}

function forApp(...more: [string, string][]): [string, string][] {
  return [['grant_type', 'client_credentials'], ...more];
}

function assertRefused(answer: TokenAnswer, error: string): void {
  assert.deepEqual([answer.status, answer.body['error']], [400, error]);
}

async function claimsOf(token: unknown) {
  const keys = (await (await t.app.request('/jwks')).json()) as JSONWebKeySet;
  const { payload } = await jwtVerify(String(token), createLocalJWKSet(keys), {
    issuer: ISSUER,
    typ: 'at+jwt',
    currentDate: new Date(t.clock.now()),
  });
  return payload;
}

describe('a token for a person', () => {
  let refreshToken: unknown;

  beforeEach(async () => {
    const tokens = await signInFor('openid opmlwomp.titles.read');
    refreshToken = tokens['refresh_token'];
  });

  it('names the person, the app, one destination and the scope, for five minutes', async () => {
    const { status, body } = await askForToken(
      forPerson(refreshToken, ['resource', OPML], ['scope', 'opmlwomp.titles.read']),
    );
    assert.equal(status, 200);
    const { access_token: token, ...rest } = body;
    assert.deepEqual(rest, {
      token_type: 'Bearer',
      expires_in: 300,
      scope: 'opmlwomp.titles.read',
    });
    const { jti, ...claims } = await claimsOf(token);
    const now = t.clock.now() / 1000;
    assert.match(String(jti), /^[\w-]{22}$/);
    assert.deepEqual(claims, {
      iss: ISSUER,
      aud: OPML,
      sub: ada.user.id,
      client_id: river.id,
      scope: 'opmlwomp.titles.read',
      iat: now,
      exp: now + 300,
    });
  });

  it('gets every scope the sign-in granted there when it names none', async () => {
    const { body } = await askForToken(forPerson(refreshToken, ['resource', OPML]));
    assert.equal(body['scope'], 'opmlwomp.titles.read');
  });

  it('is counted by app and destination', async () => {
    await askForToken(forPerson(refreshToken, ['resource', OPML]));
    assert.equal(
      await t.counted('authwomp.tokens', {
        result: 'issued',
        client_id: river.id,
        destination: 'opmlwomp',
      }),
      1,
    );
  });

  it('is refused for an unknown destination, and for two at once', async () => {
    assertRefused(
      await askForToken(forPerson(refreshToken, ['resource', 'https://evil.example'])),
      'invalid_target',
    );
    assertRefused(
      await askForToken(forPerson(refreshToken, ['resource', OPML], ['resource', TUBE])),
      'invalid_target',
    );
  });

  it('is refused when any scope is unknown, for elsewhere, or only for an app', async () => {
    for (const scope of [
      'opmlwomp.titles.read nonsense',
      'opmlwomp.titles.read tubewomp.titles.read',
      'opmlwomp.shared-lists.read',
      'openid',
      '',
    ]) {
      assertRefused(
        await askForToken(forPerson(refreshToken, ['resource', OPML], ['scope', scope])),
        'invalid_scope',
      );
    }
  });

  it('is refused at a destination the sign-in granted nothing for', async () => {
    t.store.clients.update(river.id, {
      ...settingsOf(river),
      mayAskFor: ['opmlwomp.titles.read', 'tubewomp.titles.read'],
    });
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', TUBE])), 'invalid_scope');
  });

  it('never works at AuthWomp itself', async () => {
    assertRefused(
      await askForToken(forPerson(refreshToken, ['resource', ISSUER])),
      'invalid_target',
    );
  });

  it('is refused once an admin takes the scope away', async () => {
    t.store.clients.update(river.id, { ...settingsOf(river), mayAskFor: [] });
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', OPML])), 'invalid_scope');
  });

  it('is refused when the person may not use the destination, or the calling app', async () => {
    const closed = { kind: 'groups', groupIds: [] } as const;
    t.store.clients.update(opml.id, { ...settingsOf(opml), access: { ...closed, groupIds: [] } });
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', OPML])), 'invalid_target');
    t.store.clients.update(river.id, { ...settingsOf(river), access: { ...closed, groupIds: [] } });
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', OPML])), 'invalid_grant');
  });

  it('is refused to another app that has the refresh token', async () => {
    assertRefused(
      await askForToken(forPerson(refreshToken, ['resource', OPML]), opml),
      'invalid_grant',
    );
  });

  it('is refused once the account is blocked', async () => {
    t.store.blockAccount(ada.user.id);
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', OPML])), 'invalid_grant');
  });

  it("does not work at AuthWomp's own endpoints", async () => {
    const { body } = await askForToken(forPerson(refreshToken, ['resource', OPML]));
    const headers = { authorization: `Bearer ${String(body['access_token'])}` };
    assert.equal((await t.app.request('/userinfo', { headers })).status, 401);
    assert.equal((await t.app.request('/apps', { headers })).status, 401);
    assert.equal(
      (await t.app.request('/email/any', { method: 'POST', headers, body: '{}' })).status,
      401,
    );
  });

  it('leaves a refresh without a resource as it was', async () => {
    const { status, body } = await askForToken(forPerson(refreshToken));
    assert.equal(status, 200);
    assert.equal(body['expires_in'], 3600);
    assert.ok(body['id_token']);
    const headers = { authorization: `Bearer ${String(body['access_token'])}` };
    assert.equal((await t.app.request('/userinfo', { headers })).status, 200);
  });
});

describe('what a sign-in grants', () => {
  const both = 'openid opmlwomp.titles.read tubewomp.titles.read';

  it('leaves out what the app may not have, and what no person can grant', async () => {
    const tokens = await signInFor(`${both} opmlwomp.shared-lists.read`);
    assert.equal(tokens['scope'], 'openid opmlwomp.titles.read');
  });

  it('gets a scope that an admin allows afterwards at the next token', async () => {
    const { refresh_token: refreshToken } = await signInFor(both);
    const forTube = forPerson(refreshToken, ['resource', TUBE]);
    assertRefused(await askForToken(forTube), 'invalid_scope');
    t.store.clients.update(river.id, {
      ...settingsOf(river),
      mayAskFor: ['opmlwomp.titles.read', 'tubewomp.titles.read'],
    });
    assert.equal((await askForToken(forTube)).body['scope'], 'tubewomp.titles.read');
    assert.equal((await askForToken(forPerson(refreshToken))).body['scope'], both);
  });

  it('no longer names a scope that an admin took away', async () => {
    const { refresh_token: refreshToken } = await signInFor(both);
    t.store.clients.update(river.id, { ...settingsOf(river), mayAskFor: [] });
    assert.equal((await askForToken(forPerson(refreshToken))).body['scope'], 'openid');
  });

  it('never gets a scope it did not ask for, although the app may have it', async () => {
    const { refresh_token: refreshToken } = await signInFor('openid');
    assertRefused(await askForToken(forPerson(refreshToken, ['resource', OPML])), 'invalid_scope');
  });

  it('refuses a resource, which belongs at the token endpoint', async () => {
    const response = await authorize({ scope: 'openid', resource: OPML });
    const location = new URL(response.headers.get('location') ?? '');
    assert.equal(location.searchParams.get('error'), 'invalid_target');
  });
});

describe("an app's own token", () => {
  const scope: [string, string] = ['scope', 'opmlwomp.shared-lists.read'];

  it('names only the app', async () => {
    const { status, body } = await askForToken(forApp(['resource', OPML], scope));
    assert.equal(status, 200);
    assert.equal(body['refresh_token'], undefined);
    const claims = await claimsOf(body['access_token']);
    assert.equal(claims.sub, river.id);
    assert.equal(claims['client_id'], river.id);
    assert.equal(claims.aud, OPML);
    assert.equal(claims['scope'], 'opmlwomp.shared-lists.read');
  });

  it('never holds a scope that needs a person', async () => {
    assertRefused(
      await askForToken(forApp(['resource', OPML], ['scope', 'opmlwomp.titles.read'])),
      'invalid_scope',
    );
  });

  it('needs a scope, a resource and a registration', async () => {
    assertRefused(await askForToken(forApp(['resource', OPML])), 'invalid_scope');
    assertRefused(await askForToken(forApp(scope)), 'invalid_target');
    const two: [string, string][] = [
      ['resource', ISSUER],
      ['resource', OPML],
    ];
    assertRefused(await askForToken(forApp(...two, scope)), 'invalid_target');
    assertRefused(await askForToken(forApp(['resource', OPML], scope), opml), 'invalid_scope');
  });

  it('needs the right secret', async () => {
    const response = await t.app.request('/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams([
        ['client_id', river.id],
        ['client_secret', 'wrong'],
        ...forApp(['resource', OPML], scope),
      ]),
    });
    assert.equal(response.status, 401);
  });
});

describe('a public client', () => {
  it('gets no token for another womp', async () => {
    const spa = registerClient(t, 'public', { mayAskFor: ['opmlwomp.titles.read'] });
    const resource: [string, string] = ['resource', OPML];
    assertRefused(await askForToken(forApp(resource), spa), 'unauthorized_client');
    assertRefused(await askForToken(forPerson('any', resource), spa), 'unauthorized_client');
  });
});
