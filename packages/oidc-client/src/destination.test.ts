import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { beforeEach, describe, it } from 'node:test';
import type { PersonScope } from '@wompland/domain';
import type { JWTPayload } from 'jose';
import type { Destination, Grant } from './destination.ts';
import { OidcClient } from './oidc-client.ts';
import { TokenRefusedError } from './provider.ts';
import {
  configOf,
  FakeKeyServer,
  ISSUER,
  OPML_WOMP,
  RIVER_WOMP,
  RIVER_WOMP_ID,
  TestClock,
  WOMP_SCOPES,
} from './testing.ts';

const ADAS_GRANT: Grant = { refreshToken: 'refresh-ada' };
const SCOPE = 'opmlwomp.titles.read';
/** A scope of a later version. */
const OTHER_SCOPE = 'opmlwomp.lists.read' as PersonScope;

let clock: TestClock;
let keys: FakeKeyServer;
/** The form of each request for a token. */
let tokenRequests: Record<string, string>[];
/** How the token endpoint answers, when it does not give a good token. */
let tokenAnswer: (() => Response | Promise<Response>) | undefined;
/** What the token claims, but for what is usual. */
let claims: JWTPayload;
let typ: string;
/** The requests that reached a womp. */
let calls: { url: string; authorization: string | null; init: RequestInit | undefined }[];
/** The statuses OpmlWomp answers with in turn, and 200 after those. */
let statuses: number[];
let opmlWomp: Destination;

beforeEach(async () => {
  clock = new TestClock();
  keys = new FakeKeyServer(clock);
  await keys.addKey('k1');
  tokenRequests = [];
  tokenAnswer = undefined;
  claims = {};
  typ = 'at+jwt';
  calls = [];
  statuses = [];
  opmlWomp = riverWomp(fakeFetch).destination(`${OPML_WOMP}/`);
});

function riverWomp(fetchFn: typeof fetch): OidcClient {
  return new OidcClient({
    config: configOf(RIVER_WOMP, RIVER_WOMP_ID),
    cookiePrefix: 'riverwomp',
    wompScopes: [SCOPE, OTHER_SCOPE],
    appScopes: ['opmlwomp.shared-lists.read'],
    fetch: fetchFn,
    now: clock.now,
  });
}

const fakeFetch: typeof fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url === `${ISSUER}/token`) return giveToken(init);
  if (url.startsWith(ISSUER)) return keys.fetch(input, init);
  calls.push({ url, authorization: new Headers(init?.headers).get('authorization'), init });
  return new Response('answer', { status: statuses.shift() ?? 200 });
};

async function giveToken(init: RequestInit | undefined): Promise<Response> {
  const form = Object.fromEntries(init?.body as URLSearchParams) as Record<string, string>;
  tokenRequests.push(form);
  if (tokenAnswer !== undefined) return tokenAnswer();
  const jti = `token-${tokenRequests.length}`;
  const token = await keys.token({ jti, aud: form['resource'], ...claims }, { typ });
  return Response.json({ access_token: token, expires_in: 300 });
}

const readTitles = () => opmlWomp.forPerson(ADAS_GRANT, SCOPE)('/shared/opml-lists');

describe('calling another womp', () => {
  it('asks for a token for that womp and scope, for the person, and sends it', async () => {
    const response = await readTitles();
    assert.equal(await response.text(), 'answer');
    assert.deepEqual(tokenRequests, [
      {
        grant_type: 'refresh_token',
        refresh_token: 'refresh-ada',
        resource: OPML_WOMP,
        scope: SCOPE,
      },
    ]);
    assert.equal(calls[0]?.url, `${OPML_WOMP}/shared/opml-lists`);
    assert.equal(calls[0].authorization, `Bearer ${await keys.token({ jti: 'token-1' })}`);
  });

  it('asks for a token of its own to call as itself', async () => {
    await opmlWomp.asApp('opmlwomp.shared-lists.read')('/l/ada/private.opml');
    assert.deepEqual(tokenRequests, [
      {
        grant_type: 'client_credentials',
        resource: OPML_WOMP,
        scope: 'opmlwomp.shared-lists.read',
      },
    ]);
  });

  it('keeps the caller’s own headers, but not another token', async () => {
    const headers = { accept: 'application/json', authorization: 'Bearer other' };
    await opmlWomp.forPerson(ADAS_GRANT, SCOPE)('/', { headers });
    const sent = new Headers(calls[0]?.init?.headers);
    assert.equal(sent.get('accept'), 'application/json');
    assert.notEqual(sent.get('authorization'), 'Bearer other');
  });
});

describe('keeping tokens for other womps', () => {
  it('uses one until 30 seconds before it expires', async () => {
    await readTitles();
    clock.pass(269);
    await readTitles();
    assert.equal(tokenRequests.length, 1);
    clock.pass(1);
    await readTitles();
    assert.equal(tokenRequests.length, 2);
  });

  it('asks once for calls that start together', async () => {
    await Promise.all([readTitles(), readTitles(), readTitles()]);
    assert.equal(tokenRequests.length, 1);
    assert.equal(calls.length, 3);
  });

  it('never uses one person’s token for another, or for the womp itself', async () => {
    await readTitles();
    await opmlWomp.forPerson({ refreshToken: 'refresh-bob' }, SCOPE)('/');
    await opmlWomp.asApp('opmlwomp.shared-lists.read')('/');
    assert.equal(tokenRequests.length, 3);
    assert.equal(new Set(calls.map(({ authorization }) => authorization)).size, 3);
  });

  it('never uses a token for another womp or scope', async () => {
    const client = riverWomp(fakeFetch);
    const scopes: PersonScope[] = [SCOPE, OTHER_SCOPE];
    for (const address of [OPML_WOMP, 'https://tube.example']) {
      for (const scope of scopes) {
        await client.destination(address).forPerson(ADAS_GRANT, scope)('/');
      }
    }
    assert.deepEqual(
      tokenRequests.map(({ resource, scope }) => [resource, scope]),
      [OPML_WOMP, 'https://tube.example'].flatMap((address) =>
        scopes.map((scope) => [address, scope]),
      ),
    );
    assert.equal(new Set(calls.map(({ authorization }) => authorization)).size, 4);
  });

  it('gets a new one and tries once more after a 401', async () => {
    statuses = [401];
    assert.equal((await readTitles()).status, 200);
    assert.equal(tokenRequests.length, 2);
    assert.notEqual(calls[0]?.authorization, calls[1]?.authorization);
  });

  it('gives up after a second 401', async () => {
    statuses = [401, 401];
    assert.equal((await readTitles()).status, 401);
    assert.equal(calls.length, 2);
  });

  it('does not try again after a 403', async () => {
    statuses = [403];
    assert.equal((await readTitles()).status, 403);
    assert.equal(calls.length, 1);
  });

  it('asks again after the provider failed', async () => {
    tokenAnswer = () => new Response('restarting', { status: 502 });
    await assert.rejects(readTitles(), /answered 502/);
    tokenAnswer = undefined;
    assert.equal((await readTitles()).status, 200);
  });
});

describe('keeping tokens from going astray', () => {
  for (const path of [
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example/',
    '.evil.example/',
    '@evil.example/',
    '',
  ]) {
    it(`refuses the path "${path}"`, async () => {
      await assert.rejects(opmlWomp.forPerson(ADAS_GRANT, SCOPE)(path), /Not a path/);
      assert.equal(calls.length, 0);
    });
  }

  it('sends no token that is for another womp', async () => {
    claims = { aud: 'https://tube.example' };
    await assert.rejects(readTitles(), /not for https:\/\/opml\.example/);
    assert.equal(calls.length, 0);
  });

  it('sends no sign-in access token, which an AuthWomp without destinations gives', async () => {
    tokenAnswer = () => Response.json({ access_token: 'opaque', expires_in: 3600 });
    await assert.rejects(readTitles(), /not for https:\/\/opml\.example/);
    assert.equal(calls.length, 0);
  });

  it('sends no ID token, whatever womp it names', async () => {
    typ = 'JWT';
    await assert.rejects(readTitles(), /not for https:\/\/opml\.example/);
    assert.equal(calls.length, 0);
  });

  it('says why the provider refused, for a womp that has to ask the person', async () => {
    tokenAnswer = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    await assert.rejects(
      readTitles(),
      (error) => error instanceof TokenRefusedError && error.code === 'invalid_grant',
    );
  });

  it('refuses an address with a path, which no token could name', () => {
    assert.throws(() => riverWomp(fakeFetch).destination(`${OPML_WOMP}/base`), /has no path/);
  });

  it('does not follow a redirect', async (test) => {
    const { origin, reached } = await redirectingServer(test);
    claims = { aud: origin };
    const client = riverWomp((input, init) =>
      typeof input === 'string' && input.startsWith(origin)
        ? fetch(input, init)
        : fakeFetch(input, init),
    );
    await assert.rejects(client.destination(origin).forPerson(ADAS_GRANT, SCOPE)('/lists'));
    assert.deepEqual(reached, ['/lists']);
  });
});

/** A server that sends every request elsewhere, but for discovery, and notes the paths it is asked for. */
async function redirectingServer(test: TestContext) {
  const reached: string[] = [];
  let origin = '';
  const server = createServer((request, response) => {
    if (request.url === '/.well-known/openid-configuration') {
      const endpoints = {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        jwks_uri: `${origin}/jwks`,
        scopes_supported: WOMP_SCOPES,
      };
      response.end(JSON.stringify(endpoints));
      return;
    }
    reached.push(request.url ?? '');
    response.writeHead(307, { location: '/elsewhere' }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => server.close());
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, reached };
}

it('does not follow a redirect with the refresh token and the client secret', async (test) => {
  const { origin, reached } = await redirectingServer(test);
  const client = new OidcClient({
    config: configOf(RIVER_WOMP, RIVER_WOMP_ID, origin),
    cookiePrefix: 'riverwomp',
    wompScopes: [SCOPE],
  });
  await assert.rejects(client.destination(OPML_WOMP).forPerson(ADAS_GRANT, SCOPE)('/'));
  assert.deepEqual(reached, ['/token']);
});

describe('a signal that aborts', () => {
  const failed = () => new Response('restarting', { status: 502 });

  it('asks for no token when it already has', async () => {
    const call = opmlWomp.forPerson(ADAS_GRANT, SCOPE)('/', { signal: AbortSignal.abort() });
    await assert.rejects(call, { name: 'AbortError' });
    assert.equal(tokenRequests.length, 0);
  });

  it('asks for no new token after a 401', async () => {
    const controller = new AbortController();
    const client = riverWomp((input, init) => {
      const isCall = typeof input === 'string' && input.startsWith(OPML_WOMP);
      if (!isCall) return fakeFetch(input, init);
      tokenAnswer = failed;
      controller.abort();
      return Promise.resolve(new Response('no', { status: 401 }));
    });
    const { signal } = controller;
    const call = client.destination(OPML_WOMP).forPerson(ADAS_GRANT, SCOPE)('/', { signal });
    await assert.rejects(call, { name: 'AbortError' });
    assert.equal(tokenRequests.length, 1);
  });

  it('is no longer listened to once the token is there', async (test) => {
    const { signal } = new AbortController();
    const added = test.mock.method(signal, 'addEventListener');
    const removed = test.mock.method(signal, 'removeEventListener');
    await opmlWomp.forPerson(ADAS_GRANT, SCOPE)('/', { signal });
    assert.equal(removed.mock.callCount(), added.mock.callCount());
  });
});

it('stops waiting for a token when the caller’s signal aborts', async () => {
  tokenAnswer = () => new Promise<Response>(() => {});
  const call = opmlWomp.forPerson(ADAS_GRANT, SCOPE)('/', { signal: AbortSignal.timeout(20) });
  await assert.rejects(call, { name: 'TimeoutError' });
});
