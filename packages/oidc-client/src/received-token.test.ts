import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import { SignJWT, UnsecuredJWT } from 'jose';
import { OidcClient } from './oidc-client.ts';
import {
  ADA,
  configOf,
  FakeKeyServer,
  ISSUER,
  OPML_WOMP,
  RIVER_WOMP_ID,
  TestClock,
} from './testing.ts';

const MINUTE = 60;

let clock: TestClock;
let authWomp: FakeKeyServer;
/** OpmlWomp, which other womps call. */
let app: Hono;

beforeEach(async () => {
  clock = new TestClock();
  authWomp = new FakeKeyServer(clock);
  await authWomp.addKey('k1');
  const client = new OidcClient({
    config: configOf(OPML_WOMP, 'opml-client'),
    cookiePrefix: 'opmlwomp',
    fetch: authWomp.fetch,
    now: clock.now,
  });
  app = new Hono();
  app.get('/titles', client.requirePersonToken('opmlwomp.titles.read'), (c) =>
    c.json(c.var.caller),
  );
  app.get('/moving', client.requirePersonTokenOrAccessToken('opmlwomp.titles.read'), (c) =>
    c.json({ sub: c.var.caller.sub }),
  );
  app.get('/shared', client.requireAppToken('opmlwomp.shared-lists.read'), (c) =>
    c.json(c.var.caller),
  );
});

function ask(path: string, token?: string) {
  return app.request(path, {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
}

const appToken = { sub: RIVER_WOMP_ID, scope: 'opmlwomp.shared-lists.read' };

describe('taking a token from another womp', () => {
  it('gives the route the person and the calling womp', async () => {
    const response = await ask('/titles', await authWomp.token());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sub: ADA, clientId: RIVER_WOMP_ID });
  });

  it('gives a route for apps only the calling womp', async () => {
    const response = await ask('/shared', await authWomp.token(appToken));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { clientId: RIVER_WOMP_ID });
  });

  it('finds the scope among several', async () => {
    const token = await authWomp.token({ scope: 'opmlwomp.lists.read opmlwomp.titles.read' });
    assert.equal((await ask('/titles', token)).status, 200);
  });

  const seconds = Date.parse('2026-12-01T00:00:00Z') / 1000;
  const bad: [string, () => Promise<string>][] = [
    ['for another womp', () => authWomp.token({ aud: 'https://tube.example' })],
    ['for a list of womps', () => authWomp.token({ aud: [OPML_WOMP] })],
    ['from another issuer', () => authWomp.token({ iss: 'https://evil.example' })],
    ['that has expired', () => authWomp.token({ exp: seconds - 6 })],
    ['from the future', () => authWomp.token({ iat: seconds + 6 })],
    ['without a scope claim', () => authWomp.token({ scope: undefined })],
    ['without a client id', () => authWomp.token({ client_id: undefined })],
    ['without a subject', () => authWomp.token({ sub: undefined })],
    ['without an id', () => authWomp.token({ jti: undefined })],
    ['without an expiry', () => authWomp.token({ exp: undefined })],
    ['that is an ID token', () => authWomp.token({}, { typ: 'JWT' })],
    ['that names no key', () => authWomp.token({}, { kid: undefined })],
    [
      'signed with a shared secret',
      () =>
        new SignJWT({ iss: ISSUER, aud: OPML_WOMP })
          .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt', kid: 'k1' })
          .sign(new TextEncoder().encode('secret')),
    ],
    [
      'that is not signed',
      () => Promise.resolve(new UnsecuredJWT({ iss: ISSUER, aud: OPML_WOMP }).encode()),
    ],
    [
      'signed with another key',
      async () => {
        const forger = new FakeKeyServer(clock);
        await forger.addKey('k1');
        return forger.token();
      },
    ],
    ['that is not a JWT', () => Promise.resolve('opaque')],
  ];
  for (const [what, make] of bad) {
    it(`answers 401 to a token ${what}`, async () => {
      const response = await ask('/titles', await make());
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
    });
  }

  it('answers 401 without a token in the header', async () => {
    assert.equal((await ask('/titles')).status, 401);
    const inQuery = `/titles?access_token=${await authWomp.token()}`;
    assert.equal((await ask(inQuery)).status, 401);
  });

  it('allows clocks that differ by 5 seconds', async () => {
    const late = await authWomp.token({ exp: seconds - 4 });
    const early = await authWomp.token({ iat: seconds + 5 });
    assert.equal((await ask('/titles', late)).status, 200);
    assert.equal((await ask('/titles', early)).status, 200);
  });

  it('answers 403 to a good token without the scope', async () => {
    const response = await ask(
      '/titles',
      await authWomp.token({ scope: 'opmlwomp.titles.readonly' }),
    );
    assert.equal(response.status, 403);
    assert.equal(
      response.headers.get('www-authenticate'),
      'Bearer error="insufficient_scope", scope="opmlwomp.titles.read"',
    );
  });

  it('answers 403 to an app’s own token where a person is required, and the reverse', async () => {
    const forApp = await authWomp.token({ ...appToken, scope: 'opmlwomp.titles.read' });
    const forPerson = await authWomp.token({ scope: 'opmlwomp.shared-lists.read' });
    assert.equal((await ask('/titles', forApp)).status, 403);
    assert.equal((await ask('/shared', forPerson)).status, 403);
  });
});

describe('taking a token while womps move to the new ones', () => {
  it('takes a new token, and a sign-in access token, which it logs', async (test) => {
    const lines: string[] = [];
    test.mock.method(console, 'info', (line: string) => lines.push(line));
    assert.deepEqual(await (await ask('/moving', await authWomp.token())).json(), { sub: ADA });
    assert.deepEqual(lines, []);
    assert.deepEqual(await (await ask('/moving', 'opaque')).json(), {
      sub: authWomp.opaqueSubject,
    });
    assert.deepEqual(lines, ['Took the access token of a sign-in at /moving']);
  });

  it('refuses any other token, and none', async () => {
    assert.equal((await ask('/moving', 'forged')).status, 401);
    assert.equal((await ask('/moving', await authWomp.token({ aud: ISSUER }))).status, 401);
    assert.equal((await ask('/moving')).status, 401);
  });

  it('never tries a JWT as a sign-in access token', async () => {
    await ask('/moving', await authWomp.token({ aud: ISSUER }));
    assert.equal(authWomp.userinfoRequests, 0);
  });
});

describe('checking tokens against cached keys', () => {
  const statusOfGoodToken = async () => (await ask('/titles', await authWomp.token())).status;

  it('fetches the keys once for tokens that arrive together, and again after 10 minutes', async () => {
    await Promise.all([statusOfGoodToken(), statusOfGoodToken()]);
    clock.pass(10 * MINUTE - 1);
    await statusOfGoodToken();
    assert.equal(authWomp.keyRequests, 1);
    clock.pass(1);
    await statusOfGoodToken();
    assert.equal(authWomp.keyRequests, 2);
  });

  it('goes on with the keys it has for an hour while AuthWomp is down, then answers 503', async () => {
    await statusOfGoodToken();
    authWomp.isDown = true;
    clock.pass(60 * MINUTE - 1);
    assert.equal(await statusOfGoodToken(), 200);
    clock.pass(1);
    assert.equal(await statusOfGoodToken(), 503);
    authWomp.isDown = false;
    clock.pass(30);
    assert.equal(await statusOfGoodToken(), 200);
  });

  it('waits 30 seconds after a failed fetch before it tries again', async () => {
    await statusOfGoodToken();
    authWomp.isDown = true;
    clock.pass(10 * MINUTE);
    await statusOfGoodToken();
    clock.pass(29);
    await statusOfGoodToken();
    assert.equal(authWomp.keyRequests, 2);
    clock.pass(1);
    await statusOfGoodToken();
    assert.equal(authWomp.keyRequests, 3);
  });

  it('waits as long when it has no keys at all', async () => {
    authWomp.isDown = true;
    for (let i = 0; i < 3; i++) assert.equal(await statusOfGoodToken(), 503);
    assert.equal(authWomp.requests, 1);
  });

  it('refuses an ID token without looking for its key', async () => {
    const idToken = await authWomp.token({}, { typ: 'JWT' });
    assert.equal((await ask('/titles', idToken)).status, 401);
    assert.equal(authWomp.keyRequests, 0);
  });

  it('fetches the keys again when a token names a new one', async () => {
    await statusOfGoodToken();
    await authWomp.addKey('k2');
    clock.pass(30);
    assert.equal(await statusOfGoodToken(), 200);
    assert.equal(authWomp.keyRequests, 2);
  });

  it('fetches them at most once in 30 seconds, however many keys tokens make up', async () => {
    await statusOfGoodToken();
    clock.pass(30);
    for (const kid of ['x1', 'x2', 'x3']) {
      assert.equal((await ask('/titles', await authWomp.token({}, { kid }))).status, 401);
    }
    assert.equal(authWomp.keyRequests, 2);
    assert.equal(await statusOfGoodToken(), 200);
  });
});
