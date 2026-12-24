import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { PersonScope } from '@wompland/domain';
import { Hono } from 'hono';
import { OidcClient } from './oidc-client.ts';
import { ADA, configOf, FakeKeyServer, ISSUER, OPML_WOMP, TestClock } from './testing.ts';

const CLAUDE = 'https://claude.example/client.json';
const METADATA = `${OPML_WOMP}/.well-known/oauth-protected-resource/mcp`;
const SCOPES: PersonScope[] = ['opmlwomp.titles.read', 'opmlwomp.lists.read'];
const SIGN_IN = `resource_metadata="${METADATA}", scope="${SCOPES.join(' ')}"`;

let clock: TestClock;
let authWomp: FakeKeyServer;
let app: Hono;

function clientWith(agentScopes?: PersonScope[]): OidcClient {
  return new OidcClient({
    config: configOf(OPML_WOMP, 'opml-client'),
    cookiePrefix: 'opmlwomp',
    app: { name: 'OpmlWomp', api: 'opmlwomp' },
    ...(agentScopes === undefined ? {} : { agentScopes }),
    fetch: authWomp.fetch,
    now: clock.now,
  });
}

beforeEach(async () => {
  clock = new TestClock();
  authWomp = new FakeKeyServer(clock);
  await authWomp.addKey('k1');
  const client = clientWith(SCOPES);
  app = new Hono();
  app.route('/', client.routes);
  app.post('/mcp', client.requireAgentToken(), (c) => c.json(c.var.caller));
  app.post('/titles', client.requirePersonToken('opmlwomp.titles.read'), (c) => c.text('titles'));
});

function agentToken(changes: Record<string, unknown> = {}): Promise<string> {
  return authWomp.token({ aud: `${OPML_WOMP}/mcp`, client_id: CLAUDE, ...changes });
}

async function call(path: string, token?: string): Promise<Response> {
  return app.request(path, {
    method: 'POST',
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
}

async function assertRefused(token: string | undefined, status: number, challenge: string) {
  const response = await call('/mcp', token);
  assert.equal(response.status, status);
  assert.equal(response.headers.get('www-authenticate'), `Bearer ${challenge}`);
}

describe('the MCP server of a womp', () => {
  it('says where to sign in, at both addresses that agents try', async () => {
    for (const path of ['/mcp', '']) {
      const response = await app.request(`/.well-known/oauth-protected-resource${path}`);
      assert.deepEqual(await response.json(), {
        resource: `${OPML_WOMP}/mcp`,
        resource_name: 'OpmlWomp',
        authorization_servers: [ISSUER],
        scopes_supported: SCOPES,
        bearer_methods_supported: ['header'],
      });
    }
  });

  it('gives the route the person, the agent and what they agreed to', async () => {
    const response = await call('/mcp', await agentToken());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      sub: ADA,
      clientId: CLAUDE,
      scopes: ['opmlwomp.titles.read'],
    });
  });

  it('tells an agent without a token where to sign in', () =>
    assertRefused(undefined, 401, SIGN_IN));

  it('refuses an expired token, and says where to get another', async () => {
    const token = await agentToken({ exp: clock.seconds - 60 });
    await assertRefused(token, 401, `error="invalid_token", ${SIGN_IN}`);
  });

  it('refuses a token that another womp uses at its other routes', async () => {
    await assertRefused(await authWomp.token(), 401, `error="invalid_token", ${SIGN_IN}`);
  });

  it('refuses the token of an agent at the other routes', async () => {
    assert.equal((await call('/titles', await agentToken())).status, 401);
  });

  it('refuses a token with none of its scopes, or that names no person', async () => {
    const challenge = `error="insufficient_scope", ${SIGN_IN}`;
    await assertRefused(await agentToken({ scope: 'riverwomp.rivers.read' }), 403, challenge);
    await assertRefused(await agentToken({ sub: CLAUDE }), 403, challenge);
  });

  it('is only there for a womp that names the scopes of its own API', async () => {
    const without = clientWith();
    assert.throws(() => without.requireAgentToken());
    const response = await without.routes.request('/.well-known/oauth-protected-resource');
    assert.equal(response.status, 404);
    assert.throws(() => clientWith(['riverwomp.rivers.read']).requireAgentToken());
  });
});
