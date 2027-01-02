import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';

import { headerSignIn } from './header-sign-in.ts';

const app = new Hono()
  .get('/page', headerSignIn.requireUser, (c) => c.json(c.var.user))
  .get('/person', headerSignIn.requirePersonToken('opmlwomp.lists.read'), (c) =>
    c.json(c.var.caller),
  )
  .get('/app', headerSignIn.requireAppToken('opmlwomp.shared-lists.read'), (c) =>
    c.json(c.var.caller),
  )
  .get('/agent', headerSignIn.requireAgentToken(), (c) => c.json(c.var.caller));

async function answer(path: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await app.request(path, { headers });
  return response.ok ? response.json() : response.status;
}

const withToken = (path: string, token: string) =>
  answer(path, { authorization: `Bearer ${token}` });

describe('headerSignIn', () => {
  it('knows the person that a request names', async () => {
    assert.deepEqual(await answer('/page', { 'x-person': '1 ada 100' }), {
      sub: '1',
      name: '1 Lovelace',
      username: 'ada',
      confirmedAt: 100,
    });
  });

  it('needs only the account id of a person', async () => {
    assert.deepEqual(await answer('/page', { 'x-person': '1' }), {
      sub: '1',
      name: '1 Lovelace',
      confirmedAt: 0,
    });
  });

  it('sends anyone else to sign in', async () => {
    assert.equal(await answer('/page'), 302);
  });

  it('lets through a womp that calls for a person', async () => {
    assert.deepEqual(await withToken('/person', 'opmlwomp.lists.read for 1 from river'), {
      sub: '1',
      clientId: 'river',
    });
    assert.deepEqual(await withToken('/person', 'opmlwomp.titles.read opmlwomp.lists.read for 1'), {
      sub: '1',
      clientId: 'another-womp',
    });
  });

  it('lets through a womp that calls as itself', async () => {
    assert.deepEqual(await withToken('/app', 'opmlwomp.shared-lists.read from river'), {
      clientId: 'river',
    });
  });

  it('refuses tokens as the real client does', async () => {
    assert.equal(await answer('/person'), 401);
    assert.equal(await withToken('/person', 'nonsense'), 401);
    assert.equal(await withToken('/person', 'opmlwomp.lists.write for 1'), 403);
    assert.equal(await withToken('/person', 'opmlwomp.lists.read from river'), 403);
    assert.equal(await withToken('/app', 'nonsense'), 401);
    assert.equal(await withToken('/app', 'opmlwomp.shared-lists.read for 1'), 403);
  });

  it('gives an agent the scopes that it names', async () => {
    const headers = { 'x-person': '1', 'x-scopes': 'pinwomp.pins.read pinwomp.pins.write' };
    assert.deepEqual(await answer('/agent', headers), {
      sub: '1',
      clientId: 'https://claude.example/client.json',
      scopes: ['pinwomp.pins.read', 'pinwomp.pins.write'],
    });
    assert.equal(await answer('/agent'), 401);
  });
});
