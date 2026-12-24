import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, it } from 'node:test';
import type { AppAccess } from '../core/access.ts';
import type { Scope } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import type { GroupId } from '../core/ids.ts';
import { ACCESS_TOKEN_LIFETIME_MS, REFRESH_TOKEN_LIFETIME_MS } from './store/grants.ts';
import { Store } from './store/store.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  formHeaders,
  ISSUER,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

let t: TestApp;
let admin: SignedIn;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  admin = signIn(t, { name: 'Admin', isAdmin: true });
  ada = signIn(t, { name: 'Ada' });
});

function group(name: string): GroupId {
  return t.store.groups.findByName(name)?.id ?? assert.fail(`no group ${name}`);
}

function groupNamesOf(person: SignedIn): string[] {
  return t.store.groups.idsOf(person.user.id).map((id) => t.store.groups.get(id).name);
}

function post(path: string, form: Record<string, string> | [string, string][]) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(admin.cookie),
    body: new URLSearchParams(form),
  });
}

async function page(path: string, cookie = admin.cookie): Promise<string> {
  return (await t.app.request(path, { headers: { cookie } })).text();
}

function setAccess(client: Client, access: AppAccess): void {
  t.store.clients.update(client.id, { ...t.store.clients.get(client.id), access });
}

describe('groups', () => {
  it('start as Guest, Standard and Premium, with new accounts in Guest', () => {
    assert.deepEqual(
      t.store.groups.list().map(({ name, isDefault }) => [name, isDefault]),
      [
        ['Guest', true],
        ['Standard', false],
        ['Premium', false],
      ],
    );
    assert.deepEqual(groupNamesOf(ada), ['Guest']);
  });

  it('put new accounts in whichever group is the default, and leave the rest alone', async () => {
    await post(`/admin/groups/${group('Standard')}/default`, {});
    assert.deepEqual(groupNamesOf(signIn(t, { name: 'Bob' })), ['Standard']);
    assert.deepEqual(groupNamesOf(ada), ['Guest']);
    assert.equal(t.store.groups.list().filter(({ isDefault }) => isDefault).length, 1);
  });

  it('can be added, renamed and deleted', async () => {
    await post('/admin/groups', { name: ' Beta  testers ' });
    const id = group('Beta testers');
    await post(`/admin/groups/${id}`, { name: 'BETA testers' });
    assert.equal(t.store.groups.get(id).name, 'BETA testers');
    t.store.groups.setFor(ada.user.id, [id]);
    await post(`/admin/groups/${id}/delete`, {});
    assert.equal(t.store.groups.findByName('BETA testers'), undefined);
    assert.deepEqual(groupNamesOf(ada), []);
  });

  it('refuse a name already taken, whatever its case', async () => {
    assert.equal((await post('/admin/groups', { name: 'guest' })).status, 400);
    assert.equal(
      (await post(`/admin/groups/${group('Premium')}`, { name: 'Standard' })).status,
      400,
    );
    assert.equal(t.store.groups.list().length, 3);
  });

  it('keep the default group', async () => {
    assert.equal((await post(`/admin/groups/${group('Guest')}/delete`, {})).status, 400);
    assert.ok(t.store.groups.findByName('Guest'));
  });

  it('are set for a person from their page', async () => {
    assert.match(await page(`/admin/users/${ada.user.id}`), /Guest/);
    await post(`/admin/users/${ada.user.id}/groups`, [
      ['groups', group('Standard')],
      ['groups', group('Premium')],
      ['groups', 'deleted-meanwhile'],
    ]);
    assert.deepEqual(groupNamesOf(ada).sort(), ['Premium', 'Standard']);
    await post(`/admin/users/${ada.user.id}/groups`, {});
    assert.deepEqual(groupNamesOf(ada), []);
  });

  it('are for admins only to change', async () => {
    const response = await t.app.request(`/admin/users/${ada.user.id}/groups`, {
      method: 'POST',
      headers: formHeaders(ada.cookie),
      body: new URLSearchParams({ groups: group('Premium') }),
    });
    assert.equal(response.status, 403);
    assert.deepEqual(groupNamesOf(ada), ['Guest']);
  });
});

describe('who may use an app', () => {
  const form = { name: 'App', redirect_uris: REDIRECT_URI, kind: 'confidential' };

  it('is only admins until someone chooses', async () => {
    assert.match(await page('/admin/clients/new'), /value="groups"\s+checked/);
    await post('/admin/clients', form);
    assert.deepEqual(t.store.clients.list()[0]?.access, { kind: 'groups', groupIds: [] });
    assert.match(await page('/admin'), /Admins only/);
  });

  it('is set from the app page, with its place in the menu', async () => {
    const client = registerClient(t, 'confidential');
    await post(`/admin/clients/${client.id}`, {
      ...form,
      access: 'groups',
      groups: group('Premium'),
      home_url: 'https://app.example',
      logo_url: 'https://app.example/logo.svg',
    });
    const updated = t.store.clients.get(client.id);
    assert.deepEqual(updated.access, { kind: 'groups', groupIds: [group('Premium')] });
    assert.equal(updated.homeUrl, 'https://app.example/');
    assert.equal(updated.logoUrl, 'https://app.example/logo.svg');
    await post(`/admin/clients/${client.id}`, { ...form, access: 'everyone' });
    assert.deepEqual(t.store.clients.get(client.id).access, { kind: 'everyone' });
    assert.equal(t.store.clients.get(client.id).homeUrl, undefined);
  });

  it('refuses an app URL that is not a web address, and keeps what was typed', async () => {
    const response = await post('/admin/clients', {
      ...form,
      access: 'everyone',
      home_url: 'javascript:alert(1)',
    });
    assert.equal(response.status, 400);
    const text = await response.text();
    assert.match(text, /App URL must use https/);
    assert.match(text, /value="everyone"\s+checked/);
    assert.deepEqual(t.store.clients.list(), []);
  });
});

describe('signing in to an app that only some groups may use', () => {
  let client: Client;

  beforeEach(() => {
    client = registerClient(t, 'confidential');
    setAccess(client, { kind: 'groups', groupIds: [group('Premium')] });
  });

  async function authorize(person: SignedIn): Promise<URLSearchParams> {
    const params = new URLSearchParams({
      client_id: client.id,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: 'openid profile',
      state: 's',
      code_challenge: PKCE_CHALLENGE,
      code_challenge_method: 'S256',
    });
    const response = await t.app.request(`/authorize?${params.toString()}`, {
      headers: { cookie: person.cookie },
    });
    return new URL(response.headers.get('location') ?? '').searchParams;
  }

  function token(form: Record<string, string>, secret: string | null = CLIENT_SECRET) {
    return t.app.request('/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: client.id,
        ...(secret === null ? {} : { client_secret: secret }),
        ...form,
      }),
    });
  }

  function redeem(code: string) {
    return token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: PKCE_VERIFIER,
    });
  }

  interface Tokens {
    access_token: string;
    refresh_token: string;
    id_token: string;
  }

  async function signInToApp(person: SignedIn): Promise<Tokens> {
    t.store.groups.setFor(person.user.id, [group('Premium')]);
    const code = (await authorize(person)).get('code') ?? assert.fail('no code');
    return (await (await redeem(code)).json()) as Tokens;
  }

  const refresh = (refreshToken: string) =>
    token({ grant_type: 'refresh_token', refresh_token: refreshToken });

  const bearer = (path: string, accessToken: string) =>
    t.app.request(path, { headers: { authorization: `Bearer ${accessToken}` } });

  it('sends everyone else back with access_denied', async () => {
    const answer = await authorize(ada);
    assert.equal(answer.get('error'), 'access_denied');
    assert.equal(answer.get('state'), 's');
    assert.equal(answer.get('code'), null);
  });

  it('lets in members, and admins whatever their groups', async () => {
    t.store.groups.setFor(ada.user.id, [group('Premium')]);
    assert.ok((await authorize(ada)).get('code'));
    assert.ok((await authorize(admin)).get('code'));
  });

  it('refuses a code whose person lost access before it was redeemed', async () => {
    t.store.groups.setFor(ada.user.id, [group('Premium')]);
    const code = (await authorize(ada)).get('code') ?? assert.fail();
    t.store.groups.setFor(ada.user.id, []);
    const response = await redeem(code);
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as { error: string }).error, 'invalid_grant');
  });

  it('lets the app recheck a sign-in, with fresh claims and the original sign-in time', async () => {
    const tokens = await signInToApp(ada);
    t.store.accounts.rename(ada.user.id, 'Ada Lovelace');
    t.clock.advance(60_000);
    const response = await refresh(tokens.refresh_token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const fresh = (await response.json()) as Tokens;
    const before = (await t.signingKeys.claimsOfOwnIdToken(tokens.id_token)) ?? assert.fail();
    const after = (await t.signingKeys.claimsOfOwnIdToken(fresh.id_token)) ?? assert.fail();
    assert.equal(after['sub'], ada.user.id);
    assert.equal(after['name'], 'Ada Lovelace');
    assert.equal(after['auth_time'], before['auth_time']);
    assert.equal(Number(after['iat']) - Number(before['iat']), 60);
    assert.equal((await bearer('/userinfo', fresh.access_token)).status, 200);
  });

  it('refuses the recheck and its tokens once the person loses access', async () => {
    const tokens = await signInToApp(ada);
    t.store.groups.setFor(ada.user.id, [group('Guest')]);
    assert.equal((await refresh(tokens.refresh_token)).status, 400);
    assert.equal((await bearer('/userinfo', tokens.access_token)).status, 401);
    assert.equal((await bearer('/apps', tokens.access_token)).status, 401);
  });

  it('refuses a refresh token that expired, or without the client secret, or from another app', async () => {
    const tokens = await signInToApp(ada);
    const form = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token };
    assert.equal((await token(form, 'wrong')).status, 401);
    const other = registerClient(t, 'confidential');
    assert.equal((await token({ ...form, client_id: other.id })).status, 400);
    assert.equal((await refresh(tokens.refresh_token)).status, 200);
    t.clock.advance(REFRESH_TOKEN_LIFETIME_MS);
    assert.equal((await refresh(tokens.refresh_token)).status, 400);
  });

  it('revokes every token a code led to when it is used again, even much later', async () => {
    t.store.groups.setFor(ada.user.id, [group('Premium')]);
    const code = (await authorize(ada)).get('code') ?? assert.fail();
    const tokens = (await (await redeem(code)).json()) as Tokens;
    t.clock.advance(2 * ACCESS_TOKEN_LIFETIME_MS);
    const fresh = (await (await refresh(tokens.refresh_token)).json()) as Tokens;
    assert.equal((await bearer('/userinfo', fresh.access_token)).status, 200);
    assert.equal((await redeem(code)).status, 400);
    assert.equal((await refresh(tokens.refresh_token)).status, 400);
    assert.equal((await bearer('/userinfo', fresh.access_token)).status, 401);
  });

  it('revokes the tokens of a code redeemed twice at the same moment', async () => {
    t.store.groups.setFor(ada.user.id, [group('Premium')]);
    const code = (await authorize(ada)).get('code') ?? assert.fail();
    const [first, second] = await Promise.all([redeem(code), redeem(code)]);
    const winner = first.status === 200 ? first : second;
    assert.deepEqual([first.status, second.status].sort(), [200, 400]);
    const tokens = (await winner.json()) as Tokens;
    assert.equal((await refresh(tokens.refresh_token)).status, 400);
    assert.equal((await bearer('/userinfo', tokens.access_token)).status, 401);
  });

  it('gives a public client no refresh token', async () => {
    client = registerClient(t, 'public');
    const code = (await authorize(ada)).get('code') ?? assert.fail();
    const response = await token(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: PKCE_VERIFIER,
      },
      null,
    );
    assert.equal(response.status, 200);
    assert.equal('refresh_token' in ((await response.json()) as object), false);
  });

  it('lists the account, then the apps the person may use that have a URL', async () => {
    const draft = {
      redirectUris: [REDIRECT_URI],
      authentication: { kind: 'public' as const },
      mayAskFor: [],
      mayConnect: false,
      isPartOfWompLand: false,
      createdBy: admin.user.id,
    };
    const everyone: AppAccess = { kind: 'everyone' };
    t.store.clients.create({
      ...draft,
      name: 'tube',
      access: everyone,
      homeUrl: 'https://tube.example/',
      logoUrl: 'https://tube.example/icon.svg',
    });
    t.store.clients.create({ ...draft, name: 'No URL', access: everyone });
    t.store.clients.create({
      ...draft,
      name: 'Closed',
      access: { kind: 'groups', groupIds: [] },
      homeUrl: 'https://closed.example/',
    });
    t.store.clients.create({
      ...draft,
      name: 'Perks',
      access: { kind: 'groups', groupIds: [group('Premium')] },
      homeUrl: 'https://perks.example/',
    });
    const { access_token } = await signInToApp(ada);
    assert.deepEqual(await (await bearer('/apps', access_token)).json(), {
      apps: [
        { name: 'Account', url: `${ISSUER}/account`, logo: `${ISSUER}/mark.svg` },
        { name: 'Perks', url: 'https://perks.example/' },
        { name: 'tube', url: 'https://tube.example/', logo: 'https://tube.example/icon.svg' },
      ],
    });
    // Only the profile scope gives out the person's picture.
    const pictured = t.store.accounts.create({
      name: 'Pic',
      picture: 'https://pic.example/1',
      isAdmin: true,
    });
    const logoFor = async (scopes: Scope[]) => {
      const grant = { clientId: client.id, userId: pictured.id, scopes, codeHash: '' };
      const response = await bearer('/apps', t.store.grants.createAccessToken(grant));
      return ((await response.json()) as { apps: { logo: string }[] }).apps[0]?.logo;
    };
    assert.equal(await logoFor(['openid', 'profile']), 'https://pic.example/1');
    assert.equal(await logoFor(['openid']), `${ISSUER}/mark.svg`);
    const account = await page('/account', ada.cookie);
    assert.match(account, /https:\/\/perks\.example\//);
    assert.doesNotMatch(account, /closed\.example/);
    assert.equal((await t.app.request('/apps')).status, 401);
  });
});

describe('a database from before groups', () => {
  it('keeps its apps open to everyone and puts its people in the default group', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, picture TEXT,
        is_admin INTEGER NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO users VALUES ('ada', 'Ada', NULL, 0, 'now');
      CREATE TABLE clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL,
        secret_hash TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO clients VALUES ('c1', 'App', '[]', NULL, 'ada', 'now');
      CREATE TABLE redeemed_codes (code_hash TEXT PRIMARY KEY, access_token_hash TEXT,
        expires_at INTEGER NOT NULL);`);
    old.close();
    for (let opened = 0; opened < 2; opened++) {
      const store = new Store(path);
      assert.deepEqual(store.clients.get('c1').access, { kind: 'everyone' });
      const [ada] = store.accounts.list();
      const ids = store.groups.idsOf(ada?.id ?? assert.fail());
      assert.deepEqual(
        ids.map((id) => store.groups.get(id).name),
        ['Guest'],
      );
      assert.equal(store.groups.list().length, 3);
      store.close();
    }
  });
});
