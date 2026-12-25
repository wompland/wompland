import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { decodeJwt } from 'jose';
import type { Client } from '../core/client.ts';
import type { ClientId } from '../core/ids.ts';
import { AGENT_GRANT_LIFETIME_MS, RENEWAL_GRACE_MS } from './store/agent-grants.ts';
import type { ClientSettings } from './store/clients.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  createTestApp,
  formHeaders,
  ISSUER,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  registerClient,
  signIn,
} from './testing.ts';

const CLAUDE = 'https://claude.example/oauth/client.json' as ClientId;
const CALLBACK = 'https://claude.example/callback';
const OPML_MCP = 'https://opml.example/mcp';
const RIVER_MCP = 'https://river.example/mcp';
const READ_LISTS = 'opmlwomp.lists.read';

let t: TestApp;
let claude: Client;
let opml: Client;
let ada: SignedIn;
/** What is at the address of Claude's document. */
let document: Record<string, unknown> | undefined;
/** Every address that AuthWomp asked for. */
let fetched: string[];

beforeEach(async () => {
  fetched = [];
  document = {
    client_id: CLAUDE,
    client_name: 'Claude',
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: 'none',
  };
  t = await createTestApp({
    outbound: (url) => {
      fetched.push(String(url));
      return Promise.resolve(
        String(url) === CLAUDE && document !== undefined
          ? Response.json(document)
          : new Response('', { status: 404 }),
      );
    },
  });
  opml = registerClient(t, 'confidential', {
    name: 'OpmlWomp',
    api: { destination: 'opmlwomp', address: 'https://opml.example' },
  });
  registerClient(t, 'confidential', {
    name: 'RiverWomp',
    api: { destination: 'riverwomp', address: 'https://river.example' },
  });
  ada = signIn(t);
  claude = t.store.clients.create({
    id: CLAUDE,
    name: 'Claude',
    redirectUris: [CALLBACK, 'http://localhost/callback'],
    authentication: { kind: 'public' },
    access: { kind: 'everyone' },
    mayAskFor: [],
    mayConnect: false,
    isPartOfWompLand: false,
    createdBy: ada.user.id,
  });
});

function change(client: Client, settings: Partial<ClientSettings>): void {
  t.store.clients.update(client.id, { ...client, ...settings });
}

function authorizeUrl(params: Record<string, string> = {}): string {
  const query = new URLSearchParams({
    client_id: CLAUDE,
    redirect_uri: CALLBACK,
    response_type: 'code',
    scope: `${READ_LISTS} offline_access`,
    resource: OPML_MCP,
    state: 'state-1',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    ...params,
  });
  return `/authorize?${query.toString()}`;
}

async function visit(url: string, { cookie } = ada): Promise<Response> {
  return t.app.request(url, { headers: { cookie } });
}

/** Where a redirect goes, and what it carries. */
function redirectOf(response: Response): URL {
  assert.equal(response.status, 302);
  return new URL(response.headers.get('location') ?? '', ISSUER);
}

/** What the page says to someone who cannot connect the agent. They stay on AuthWomp. */
async function refusalOf(params: Record<string, string>): Promise<string> {
  const response = await visit(authorizeUrl(params));
  assert.ok([400, 403].includes(response.status), `answered ${response.status}`);
  return response.text();
}

async function decide(decision: string, url: string, scopes = READ_LISTS): Promise<Response> {
  return t.app.request(url, {
    method: 'POST',
    headers: formHeaders(ada.cookie),
    body: new URLSearchParams({ user: ada.user.id, scopes, decision }),
  });
}

async function agree(url = authorizeUrl(), scopes = READ_LISTS): Promise<string> {
  const response = await decide('connect', url, scopes);
  return redirectOf(response).searchParams.get('code') ?? assert.fail('no code');
}

interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  error?: string;
}

async function askForTokens(form: Record<string, string>): Promise<Tokens> {
  const response = await t.app.request('/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLAUDE, resource: OPML_MCP, ...form }),
  });
  return (await response.json()) as Tokens;
}

function redeem(code: string, form: Record<string, string> = {}): Promise<Tokens> {
  return askForTokens({
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    code_verifier: PKCE_VERIFIER,
    ...form,
  });
}

function refresh(token: string, form: Record<string, string> = {}): Promise<Tokens> {
  return askForTokens({ grant_type: 'refresh_token', refresh_token: token, ...form });
}

async function connect(): Promise<Tokens> {
  return redeem(await agree());
}

describe('finding out how to sign in', () => {
  it('serves the same metadata at both addresses that MCP clients try', async () => {
    const [oauth, oidc] = await Promise.all(
      ['oauth-authorization-server', 'openid-configuration'].map(async (name) => {
        const response = await t.app.request(`/.well-known/${name}`);
        return (await response.json()) as Record<string, unknown>;
      }),
    );
    assert.deepEqual(oauth, oidc);
    assert.equal(oauth?.['client_id_metadata_document_supported'], true);
    assert.equal(oauth?.['authorization_response_iss_parameter_supported'], true);
  });
});

describe('asking to connect an agent', () => {
  it('always asks the person, and says for which womp and where they go next', async () => {
    await connect();
    const response = await visit(authorizeUrl());
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.match(page, /Connect Claude to OpmlWomp\?/);
    assert.match(page, /Read your lists, private ones included/);
    assert.match(page, /Claude, from\s+<strong>claude\.example<\/strong>/);
    assert.doesNotMatch(page, /program on this computer/);
  });

  it('warns when it goes back to a program on the computer', async () => {
    const url = authorizeUrl({ redirect_uri: 'http://localhost:51234/callback' });
    assert.match(await (await visit(url)).text(), /program on this computer \(localhost:51234\)/);
  });

  it('says that an answer comes from here, also when it is an error', async () => {
    const code = await decide('connect', authorizeUrl());
    const refused = await decide('cancel', authorizeUrl());
    for (const response of [code, refused]) {
      assert.equal(redirectOf(response).searchParams.get('iss'), ISSUER);
    }
  });

  it('refuses a redirect URI that is not in its document', async () => {
    const response = await visit(authorizeUrl({ redirect_uri: 'https://evil.example/' }));
    assert.equal(response.status, 400);
  });

  it('refuses anything but the MCP server of a womp that is here', async () => {
    for (const resource of ['https://opml.example', 'https://else.example/mcp', '']) {
      assert.match(await refusalOf({ resource }), /Name the MCP server of one womp/, resource);
    }
  });

  it('refuses scopes that are of another womp, or that no womp has', async () => {
    for (const scope of ['riverwomp.rivers.read', 'opmlwomp.nothing', 'openid']) {
      assert.match(await refusalOf({ scope }), /offers agents none of these scopes/, scope);
    }
  });

  it('refuses someone who may not use the womp', async () => {
    change(opml, { access: { kind: 'groups', groupIds: [] } });
    assert.match(await refusalOf({}), /This account may not use OpmlWomp/);
  });

  it('shows the page also when the agent asks for no page', async () => {
    const response = await visit(authorizeUrl({ prompt: 'none' }));
    assert.match(await response.text(), /Connect Claude to OpmlWomp\?/);
  });
});

describe('connecting an agent that nobody connected before', () => {
  beforeEach(() => t.store.clients.delete(claude.id));

  it('needs only its address, and works from then on', async () => {
    assert.match(await (await visit(authorizeUrl())).text(), /Connect Claude to OpmlWomp\?/);
    const { refresh_token } = await connect();
    assert.equal((await refresh(refresh_token)).scope, READ_LISTS);
    const { name, redirectUris, access } = t.store.clients.get(CLAUDE);
    assert.deepEqual([name, redirectUris, access], ['Claude', [CALLBACK], { kind: 'everyone' }]);
  });

  it('stores nothing until the person agrees', async () => {
    await visit(authorizeUrl());
    const refused = redirectOf(await decide('cancel', authorizeUrl()));
    assert.equal(refused.searchParams.get('error'), 'access_denied');
    assert.equal(t.store.clients.find(CLAUDE), undefined);
  });

  it('reads nothing for a visitor who has not signed in', async () => {
    const response = await t.app.request(authorizeUrl());
    const login = redirectOf(response);
    assert.equal(login.pathname, '/login');
    assert.equal(login.searchParams.get('return_to'), authorizeUrl());
    assert.deepEqual(fetched, []);
  });

  it('reads nothing at what is not the address of a document', async () => {
    const response = await visit(authorizeUrl({ client_id: 'https://claude.example/ your bank' }));
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /your bank/);
    assert.deepEqual(fetched, []);
  });

  it('refuses one without a good document, or with the name of an app', async () => {
    for (const bad of [undefined, { ...document, client_name: 'opmlwomp' }]) {
      document = bad;
      for (const response of [
        await visit(authorizeUrl()),
        await decide('connect', authorizeUrl()),
      ]) {
        assert.equal(response.status, 400);
        assert.match(await response.text(), /cannot be connected/);
      }
    }
    assert.equal(t.store.clients.find(CLAUDE), undefined);
  });

  it('refuses to send people to a site that is not in its document', async () => {
    const response = await visit(authorizeUrl({ redirect_uri: 'https://evil.example/' }));
    assert.equal(response.status, 400);
  });

  it('lets two agents have the same name, and shows where each is from', async () => {
    t.store.clients.create({ ...claude, id: 'https://evil.example/client.json' as ClientId });
    const page = await (await visit(authorizeUrl())).text();
    assert.match(page, /Claude, from\s+<strong>claude\.example<\/strong>/);
  });
});

describe('the site of an agent', () => {
  it('gets nobody who has not signed in', async () => {
    for (const params of [{ response_type: 'token' }, { prompt: 'none' }]) {
      assert.equal(redirectOf(await t.app.request(authorizeUrl(params))).pathname, '/login');
    }
  });

  it('gets nobody who has not answered the page', async () => {
    t.store.clients.delete(claude.id);
    const bad = [{ response_type: 'token' }, { resource: '' }, { prompt: 'none login' }];
    for (const params of bad) await refusalOf(params);
  });

  it('gets nobody after they sign out', async () => {
    const query = new URLSearchParams({ client_id: CLAUDE, post_logout_redirect_uri: CALLBACK });
    assert.equal((await t.app.request(`/end-session?${query.toString()}`)).status, 400);
  });
});

describe('the tokens of an agent', () => {
  it('work only at the MCP server, for 15 minutes', async () => {
    const tokens = await connect();
    const claims = decodeJwt(tokens.access_token);
    assert.equal(claims.aud, OPML_MCP);
    assert.equal(claims.sub, ada.user.id);
    assert.equal(claims['client_id'], CLAUDE);
    assert.equal(tokens.scope, READ_LISTS);
    assert.equal(tokens.expires_in, 15 * 60);
  });

  it('are counted for all agents together', async () => {
    await connect();
    const attributes = { result: 'issued', client_id: 'agent', destination: 'opmlwomp' };
    assert.equal(await t.counted('authwomp.tokens', attributes), 1);
  });

  it('are given to a program that listens on any port', async () => {
    const redirect_uri = 'http://localhost:51234/callback';
    const code = await agree(authorizeUrl({ redirect_uri }));
    assert.equal((await redeem(code, { redirect_uri })).scope, READ_LISTS);
  });

  it('are refused for another resource than the person agreed to', async () => {
    assert.equal((await redeem(await agree(), { resource: RIVER_MCP })).error, 'invalid_target');
    const { refresh_token } = await connect();
    assert.equal((await refresh(refresh_token, { resource: RIVER_MCP })).error, 'invalid_target');
  });

  it('are separate for each womp', async () => {
    const lists = await connect();
    const scope = 'riverwomp.rivers.read';
    const code = await agree(authorizeUrl({ resource: RIVER_MCP, scope }), scope);
    const rivers = await redeem(code, { resource: RIVER_MCP });
    assert.equal(decodeJwt(rivers.access_token).aud, RIVER_MCP);
    assert.equal((await refresh(lists.refresh_token)).scope, READ_LISTS);
  });

  it('stop when the person may no longer use the womp', async () => {
    const { refresh_token } = await connect();
    change(opml, { access: { kind: 'groups', groupIds: [] } });
    assert.equal((await refresh(refresh_token)).error, 'invalid_grant');
  });
});

describe('replacing the refresh token of an agent', () => {
  it('gives a new one each time', async () => {
    const first = await connect();
    const second = await refresh(first.refresh_token);
    const third = await refresh(second.refresh_token);
    const all = [first, second, third].map(({ refresh_token }) => refresh_token);
    assert.equal(new Set(all).size, 3);
  });

  it('gives the same one again to an agent that missed the answer', async () => {
    const { refresh_token } = await connect();
    const missed = await refresh(refresh_token);
    t.clock.advance(RENEWAL_GRACE_MS);
    const again = await refresh(refresh_token);
    assert.equal(again.refresh_token, missed.refresh_token);
    assert.equal((await refresh(again.refresh_token)).scope, READ_LISTS);
  });

  it('ends the grant when an old one comes back later', async () => {
    const { refresh_token: old } = await connect();
    const { refresh_token: current } = await refresh(old);
    t.clock.advance(RENEWAL_GRACE_MS + 1);
    assert.equal((await refresh(old)).error, 'invalid_grant');
    assert.equal((await refresh(current)).error, 'invalid_grant');
  });

  it('ends the grant when its code is used again', async () => {
    const code = await agree();
    const { refresh_token } = await redeem(code);
    assert.equal((await redeem(code)).error, 'invalid_grant');
    assert.equal((await refresh(refresh_token)).error, 'invalid_grant');
  });

  it('ends the grant when its code is used again months later', async () => {
    const code = await agree();
    const first = await redeem(code);
    t.clock.advance(AGENT_GRANT_LIFETIME_MS - 1);
    const second = await refresh(first.refresh_token);
    signIn(t); // Clears out what has expired.
    assert.equal((await redeem(code)).error, 'invalid_grant');
    assert.equal((await refresh(second.refresh_token)).error, 'invalid_grant');
  });

  it('refuses it to another client', async () => {
    const { refresh_token } = await connect();
    const other = t.store.clients.create({
      ...claude,
      id: 'https://other.example/client.json' as ClientId,
      name: 'Other',
    });
    const answer = await refresh(refresh_token, { client_id: other.id });
    assert.equal(answer.error, 'invalid_grant');
  });

  it('ends a grant that is not used for 90 days, counted from its last use', async () => {
    const first = await connect();
    t.clock.advance(AGENT_GRANT_LIFETIME_MS - 1);
    const second = await refresh(first.refresh_token);
    t.clock.advance(AGENT_GRANT_LIFETIME_MS - 1);
    const third = await refresh(second.refresh_token);
    t.clock.advance(AGENT_GRANT_LIFETIME_MS);
    assert.equal((await refresh(third.refresh_token)).error, 'invalid_grant');
  });
});

describe('ending what an agent may do', () => {
  it('lists each one on the account page, and disconnects only that one', async () => {
    const first = await connect();
    const second = await connect();
    const page = await (await visit('/account')).text();
    assert.match(page, /Claude \(claude\.example\) in OpmlWomp/);
    const [grantId = ''] = first.refresh_token.split('.');
    await t.app.request(`/account/agents/${grantId}/disconnect`, {
      method: 'POST',
      headers: formHeaders(ada.cookie),
    });
    assert.equal((await refresh(first.refresh_token)).error, 'invalid_grant');
    assert.equal((await refresh(second.refresh_token)).scope, READ_LISTS);
  });

  it('does not let someone else disconnect it', async () => {
    const { refresh_token } = await connect();
    const [grantId = ''] = refresh_token.split('.');
    await t.app.request(`/account/agents/${grantId}/disconnect`, {
      method: 'POST',
      headers: formHeaders(signIn(t).cookie),
    });
    assert.equal((await refresh(refresh_token)).scope, READ_LISTS);
  });

  it('happens when the account is blocked', async () => {
    await connect();
    t.store.blockAccount(ada.user.id);
    assert.deepEqual(t.store.agentGrants.listFor(ada.user.id), []);
  });

  it('happens when the account or the agent is deleted', async () => {
    const admin = signIn(t, { isAdmin: true });
    await connect();
    t.store.clients.delete(claude.id);
    assert.deepEqual(t.store.agentGrants.listFor(ada.user.id), []);
    t.store.deleteAccount(ada.user.id, admin.user.id);
  });
});

describe('agents in /admin', () => {
  let admin: SignedIn;

  beforeEach(() => {
    admin = signIn(t, { isAdmin: true });
  });

  function post(path: string, form: [string, string][]): Promise<Response> | Response {
    return t.app.request(`/admin/clients${path}`, {
      method: 'POST',
      headers: formHeaders(admin.cookie),
      body: new URLSearchParams(form),
    });
  }

  it('are listed as agents', async () => {
    assert.match(await (await visit('/admin', admin)).text(), />Agent</);
  });

  it('stop working for people who may not use them', async () => {
    const { refresh_token } = await connect();
    await post(`/${encodeURIComponent(CLAUDE)}`, [['access', 'groups']]);
    assert.equal((await refresh(refresh_token)).error, 'invalid_grant');
    assert.match(await refusalOf({}), /This account may not use Claude/);
  });

  it('do not keep their name from an app', async () => {
    await post('', [
      ['name', 'Claude'],
      ['redirect_uris', 'https://app.example/callback'],
    ]);
    assert.equal(t.store.clients.list().filter(({ name }) => name === 'Claude').length, 2);
  });

  it('takes over new redirect URIs, but not a new name', async () => {
    document = {
      ...document,
      client_name: 'OpmlWomp',
      redirect_uris: ['https://claude.example/new'],
    };
    await t.agentDocuments.refreshAll();
    const { name, redirectUris } = t.store.clients.get(CLAUDE);
    assert.deepEqual([name, redirectUris], ['Claude', ['https://claude.example/new']]);
  });

  it('keeps one whose document is gone, and says so', async () => {
    document = undefined;
    const page = await visit(`/admin/clients/${encodeURIComponent(CLAUDE)}`, admin);
    assert.match(await page.text(), /cannot be used now/);
    assert.deepEqual(t.store.clients.get(CLAUDE).redirectUris, claude.redirectUris);
  });
});
