import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import { personScopesIn } from '../core/destinations.ts';
import type { ClientSettings } from './store/clients.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  formHeaders,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

const OPML = 'https://opml.example';
const TUBE = 'https://tube.example';
const DAY = 24 * 60 * 60 * 1000;

let t: TestApp;
let reader: Client;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  registerClient(t, 'confidential', {
    name: 'OpmlWomp',
    api: { destination: 'opmlwomp', address: OPML },
  });
  registerClient(t, 'confidential', {
    name: 'TubeWomp',
    api: { destination: 'tubewomp', address: TUBE },
  });
  reader = registerClient(t, 'confidential', {
    name: 'ReaderWomp',
    mayAskFor: ['opmlwomp.titles.read', 'tubewomp.titles.read'],
    mayConnect: true,
  });
  ada = signIn(t);
});

function change(client: Client, settings: Partial<ClientSettings>): void {
  t.store.clients.update(client.id, { ...client, ...settings });
}

function authorizeUrl(params: Record<string, string> = {}): string {
  const query = new URLSearchParams({
    client_id: reader.id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid offline_access opmlwomp.titles.read',
    state: 'state-1',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    ...params,
  });
  return `/authorize?${query.toString()}`;
}

async function visit(url: string, cookie = ada.cookie): Promise<Response> {
  return t.app.request(url, { headers: { cookie } });
}

/** Presses a button on the connect page. */
async function decide(
  decision: 'connect' | 'cancel',
  {
    url = authorizeUrl(),
    shownTo = ada,
    shown = 'opmlwomp.titles.read',
    headers = formHeaders(ada.cookie),
  } = {},
): Promise<Response> {
  return t.app.request(url, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ user: shownTo.user.id, scopes: shown, decision }),
  });
}

/** What a redirect back to the app carries. */
function answerOf(response: Response): URLSearchParams {
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin + location.pathname, REDIRECT_URI);
  return location.searchParams;
}

interface TokenAnswer {
  status: number;
  body: Record<string, unknown>;
}

async function askForToken(form: Record<string, string>, client = reader): Promise<TokenAnswer> {
  const response = await t.app.request('/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client.id, client_secret: CLIENT_SECRET, ...form }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function redeem(code: string): Promise<TokenAnswer> {
  return askForToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: PKCE_VERIFIER,
  });
}

/** Connects ReaderWomp for Ada and returns the connection's refresh token. */
async function connect(scope = 'openid offline_access opmlwomp.titles.read'): Promise<string> {
  const shown = scope.split(' ').slice(2).join(' ');
  const code = answerOf(await decide('connect', { url: authorizeUrl({ scope }), shown })).get(
    'code',
  );
  const { status, body } = await redeem(code ?? assert.fail('no code'));
  assert.equal(status, 200);
  return String(body['refresh_token']);
}

function useConnection(token: string, resource = OPML, client = reader): Promise<TokenAnswer> {
  return askForToken({ grant_type: 'refresh_token', refresh_token: token, resource }, client);
}

async function assertRefused(answer: Promise<TokenAnswer>, error = 'invalid_grant') {
  const { status, body } = await answer;
  assert.deepEqual([status, body['error']], [400, error]);
}

describe('the connect page', () => {
  it('names the person, the app and what it may do, and gives no code yet', async () => {
    const response = await visit(authorizeUrl());
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.match(page, /Connect ReaderWomp\?/);
    assert.match(page, /In OpmlWomp/);
    assert.doesNotMatch(page, /In TubeWomp/);
    assert.ok(page.includes(ada.user.name));
  });

  it('sends the person back with a code once they agree', async () => {
    const answer = answerOf(await decide('connect'));
    assert.ok(answer.get('code'));
    assert.equal(answer.get('state'), 'state-1');
  });

  it('sends the person back with access_denied when they cancel', async () => {
    const answer = answerOf(await decide('cancel'));
    assert.equal(answer.get('error'), 'access_denied');
    assert.equal(answer.get('code'), null);
  });

  it('asks again when someone else has signed in since it was shown', async () => {
    const grace = signIn(t, { name: 'Grace' });
    const response = await decide('connect', { headers: formHeaders(grace.cookie) });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Grace/);
  });

  it('asks again when the app may ask for more than was shown', async () => {
    const scope = 'openid offline_access opmlwomp.titles.read tubewomp.titles.read';
    const url = authorizeUrl({ scope });
    const response = await decide('connect', { url, shown: 'opmlwomp.titles.read' });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /In TubeWomp/);
  });

  it('gives no code on cancel, even if the app may no longer keep a connection', async () => {
    change(reader, { mayConnect: false });
    const answer = answerOf(await decide('cancel'));
    assert.equal(answer.get('error'), 'access_denied');
    assert.equal(answer.get('code'), null);
  });

  it('refuses an answer that another site posts', async () => {
    const headers = { ...formHeaders(ada.cookie), origin: 'https://evil.example' };
    assert.equal((await decide('connect', { headers })).status, 403);
  });

  it('asks again even when the app is already connected', async () => {
    await connect();
    assert.equal((await visit(authorizeUrl())).status, 200);
  });

  it('answers consent_required instead with prompt=none', async () => {
    const answer = answerOf(await visit(authorizeUrl({ prompt: 'none' })));
    assert.equal(answer.get('error'), 'consent_required');
    const attributes = { result: 'consent_required', client_id: reader.id };
    assert.equal(await t.counted('authwomp.silent_sign_ins', attributes), 1);
  });
});

describe('the connect page of an app that manages lists and rivers', () => {
  const RIVER = 'https://river.example';
  const ASKED =
    'opmlwomp.lists.read opmlwomp.lists.write opmlwomp.lists.share riverwomp.rivers.read riverwomp.rivers.write';
  const scope = `openid offline_access ${ASKED}`;

  beforeEach(() => {
    registerClient(t, 'confidential', {
      name: 'RiverWomp',
      api: { destination: 'riverwomp', address: RIVER },
    });
    change(reader, { mayAskFor: personScopesIn(ASKED) });
  });

  it('says in plain words what it may do at each womp', async () => {
    const page = await (await visit(authorizeUrl({ scope }))).text();
    const lines = [...page.matchAll(/<(?:dt|li)[^>]*>([^<\s][^<]*)</g)].map(([, line]) => line);
    assert.deepEqual(lines, [
      'In OpmlWomp',
      'Read your lists, private ones included',
      'Create lists, and change their feeds and folders',
      'Let another womp read one of your private lists',
      'In RiverWomp',
      'Read your rivers and their posts and icons, private ones included',
      'Create private rivers, and remove them',
    ]);
  });

  it('gets it a token for RiverWomp with only the scopes of RiverWomp', async () => {
    const { status, body } = await useConnection(await connect(scope), RIVER);
    assert.equal(status, 200);
    assert.equal(body['scope'], 'riverwomp.rivers.read riverwomp.rivers.write');
  });
});

describe('an app that may not keep a connection', () => {
  it('signs the person in as usual', async () => {
    change(reader, { mayConnect: false });
    const code = answerOf(await visit(authorizeUrl())).get('code');
    const { body } = await redeem(code ?? assert.fail('no code'));
    assert.equal(body['scope'], 'openid opmlwomp.titles.read');
    assert.deepEqual(t.store.connections.listFor(ada.user.id), []);
  });

  it('is what an app that gets no womp scope is too', async () => {
    const answer = answerOf(await visit(authorizeUrl({ scope: 'openid offline_access' })));
    assert.ok(answer.get('code'));
  });
});

describe('a connection of an app that asks for more than it may have', () => {
  const both = 'openid offline_access opmlwomp.titles.read tubewomp.titles.read';

  beforeEach(() => change(reader, { mayAskFor: ['opmlwomp.titles.read'] }));

  it('is asked about without the rest', async () => {
    const page = await (await visit(authorizeUrl({ scope: both }))).text();
    assert.match(page, /In OpmlWomp/);
    assert.doesNotMatch(page, /In TubeWomp/);
  });

  it('does not get the rest when an admin allows it later, because no page named it', async () => {
    const answer = answerOf(await decide('connect', { url: authorizeUrl({ scope: both }) }));
    const { body } = await redeem(answer.get('code') ?? assert.fail('no code'));
    assert.equal(body['scope'], 'openid offline_access opmlwomp.titles.read');
    const token = String(body['refresh_token']);
    change(reader, { mayAskFor: ['opmlwomp.titles.read', 'tubewomp.titles.read'] });
    assert.equal((await useConnection(token)).status, 200);
    await assertRefused(useConnection(token, TUBE), 'invalid_scope');
  });

  it('is not started when it may have none of it', async () => {
    change(reader, { mayAskFor: [] });
    assert.ok(answerOf(await visit(authorizeUrl({ scope: both }))).get('code'));
  });
});

describe('a connection', () => {
  it('says it was granted offline_access', async () => {
    const code = answerOf(await decide('connect')).get('code');
    const { body } = await redeem(code ?? assert.fail('no code'));
    assert.equal(body['scope'], 'openid offline_access opmlwomp.titles.read');
  });

  it('keeps working past 30 days without a new sign-in', async () => {
    const token = await connect();
    for (const days of [31, 400]) {
      t.clock.advance(days * DAY);
      const { status, body } = await useConnection(token);
      assert.equal(status, 200);
      assert.equal(body['refresh_token'], undefined);
    }
  });

  it('records when it was last used', async () => {
    const token = await connect();
    t.clock.advance(DAY);
    await useConnection(token);
    const [connection] = t.store.connections.listFor(ada.user.id);
    assert.equal(connection?.connectedAt, '2026-01-01T00:00:00.000Z');
    assert.equal(connection.lastUsedAt, '2026-01-02T00:00:00.000Z');
  });

  it('gives tokens only for other womps, and only for what the person agreed to', async () => {
    const token = await connect();
    await assertRefused(
      askForToken({ grant_type: 'refresh_token', refresh_token: token }),
      'invalid_target',
    );
    await assertRefused(useConnection(token, TUBE), 'invalid_scope');
  });

  it('is refused to another app that has its token', async () => {
    const token = await connect();
    const other = registerClient(t, 'confidential', { name: 'Other', mayConnect: true });
    await assertRefused(useConnection(token, OPML, other));
  });

  it('is replaced, with its token and scopes, when the person connects again', async () => {
    const old = await connect();
    const token = await connect('openid offline_access tubewomp.titles.read');
    await assertRefused(useConnection(old));
    assert.equal((await useConnection(token, TUBE)).status, 200);
    await assertRefused(useConnection(token, OPML), 'invalid_scope');
    assert.equal(t.store.connections.listFor(ada.user.id).length, 1);
  });

  it('lasts when the person signs out of AuthWomp in the browser', async () => {
    const token = await connect();
    await t.app.request('/end-session', { method: 'POST', headers: formHeaders(ada.cookie) });
    assert.match((await visit('/account')).headers.get('location') ?? '', /^\/login/);
    assert.equal((await useConnection(token)).status, 200);
  });

  it('ends when its code is used again', async () => {
    const code = answerOf(await decide('connect')).get('code') ?? assert.fail('no code');
    const { body } = await redeem(code);
    await assertRefused(redeem(code));
    await assertRefused(useConnection(String(body['refresh_token'])));
  });

  it('ends when the account is blocked, and stays ended after it is unblocked', async () => {
    const token = await connect();
    t.store.blockAccount(ada.user.id);
    await assertRefused(useConnection(token));
    t.store.accounts.unblock(ada.user.id);
    await assertRefused(useConnection(token));
  });

  it('gives nothing to a blocked account, even if it outlived the block', async () => {
    const token = await connect();
    // An AuthWomp from before connections blocks an account without ending them.
    t.store.accounts.block(ada.user.id);
    await assertRefused(useConnection(token));
  });

  it('ends when the account is deleted', async () => {
    const token = await connect();
    t.store.deleteAccount(ada.user.id, signIn(t, { isAdmin: true }).user.id);
    await assertRefused(useConnection(token));
  });

  it('gives nothing while the person may not use the app', async () => {
    const token = await connect();
    change(reader, { access: { kind: 'groups', groupIds: [] } });
    await assertRefused(useConnection(token));
  });

  it('gives nothing while an admin does not let the app keep connections', async () => {
    const token = await connect();
    change(reader, { mayConnect: false });
    await assertRefused(useConnection(token));
  });
});

describe('connected apps on the account page', () => {
  const disconnect = (cookie: string) =>
    t.app.request(`/account/connections/${reader.id}/disconnect`, {
      method: 'POST',
      headers: formHeaders(cookie),
    });

  it('are not mentioned when there are none', async () => {
    assert.doesNotMatch(await (await visit('/account')).text(), /Connected apps/);
  });

  it('are listed with what they may do and when they were used', async () => {
    const token = await connect();
    assert.match(await (await visit('/account')).text(), /Connected 2026-01-01, not used yet/);
    t.clock.advance(DAY);
    await useConnection(token);
    const page = await (await visit('/account')).text();
    assert.match(page, /Disconnect ReaderWomp/);
    assert.match(page, /In OpmlWomp/);
    assert.match(page, /last used 2026-01-02/);
  });

  it('stop at once when the person disconnects them', async () => {
    const token = await connect();
    const response = await disconnect(ada.cookie);
    assert.equal(response.headers.get('location'), '/account?notice=disconnected');
    await assertRefused(useConnection(token));
    assert.doesNotMatch(await (await visit('/account')).text(), /Connected apps/);
  });

  it('cannot be disconnected by someone else', async () => {
    const token = await connect();
    await disconnect(signIn(t, { name: 'Grace' }).cookie);
    assert.equal((await useConnection(token)).status, 200);
  });
});

describe('a womp that says whose connection it wants', () => {
  it('gets one for that person', async () => {
    const url = authorizeUrl({ login_hint: ada.user.id });
    assert.equal((await visit(url)).status, 200);
    assert.ok(answerOf(await decide('connect', { url })).get('code'));
  });

  it('gets none of someone else who is signed in, with or without a page', async () => {
    const bob = signIn(t);
    for (const isPartOfWompLand of [false, true]) {
      change(reader, { isPartOfWompLand });
      for (const prompt of ['', 'none']) {
        const url = authorizeUrl({ login_hint: ada.user.id, prompt });
        const answer = answerOf(await visit(url, bob.cookie));
        assert.equal(answer.get('error'), 'account_selection_required');
      }
    }
  });
});

describe('an app that is part of WompLand', () => {
  const both = 'openid offline_access opmlwomp.titles.read tubewomp.titles.read';

  beforeEach(() => change(reader, { isPartOfWompLand: true }));

  /** Connects without a page, and returns the connection's refresh token. */
  async function connectUnasked(scope = both): Promise<string> {
    const code = answerOf(await visit(authorizeUrl({ scope, prompt: 'none' }))).get('code');
    const { body } = await redeem(code ?? assert.fail('no code'));
    assert.match(String(body['scope']), /offline_access/);
    return String(body['refresh_token']);
  }

  it('connects without the connect page', async () => {
    const answer = answerOf(await visit(authorizeUrl()));
    assert.ok(answer.get('code'));
    assert.equal(t.store.connections.listFor(ada.user.id).length, 0);
    assert.equal((await redeem(answer.get('code')!)).status, 200);
    assert.equal(t.store.connections.listFor(ada.user.id).length, 1);
  });

  it('gets a code with prompt=none, and a connection that works', async () => {
    assert.equal((await useConnection(await connectUnasked())).status, 200);
  });

  it('gets a scope that an admin approves later in the connection it has', async () => {
    change(reader, { mayAskFor: ['opmlwomp.titles.read'], isPartOfWompLand: true });
    const token = await connectUnasked();
    await assertRefused(useConnection(token, TUBE), 'invalid_scope');
    change(reader, { isPartOfWompLand: true });
    const { status, body } = await useConnection(token, TUBE);
    assert.deepEqual([status, body['scope']], [200, 'tubewomp.titles.read']);
  });

  it('gets the same for a connection from before it was part of WompLand', async () => {
    change(reader, {});
    const token = await connect();
    await assertRefused(useConnection(token, TUBE), 'invalid_scope');
    change(reader, { isPartOfWompLand: true });
    assert.equal((await useConnection(token, TUBE)).status, 200);
  });

  it('loses a scope at once when an admin takes it away', async () => {
    const token = await connectUnasked();
    change(reader, { mayAskFor: ['opmlwomp.titles.read'], isPartOfWompLand: true });
    await assertRefused(useConnection(token, TUBE), 'invalid_scope');
  });

  it('gets nothing for someone who may not use it', async () => {
    const token = await connectUnasked();
    change(reader, { access: { kind: 'groups', groupIds: [] }, isPartOfWompLand: true });
    await assertRefused(useConnection(token));
    assert.equal(answerOf(await visit(authorizeUrl())).get('error'), 'access_denied');
  });

  it('is not under Connected apps, while other apps are', async () => {
    await connectUnasked();
    assert.doesNotMatch(await (await visit('/account')).text(), /Connected apps/);
    change(reader, {});
    assert.match(await (await visit('/account')).text(), /Connected apps[\s\S]*ReaderWomp/);
  });
});
