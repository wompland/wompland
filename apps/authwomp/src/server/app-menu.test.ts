import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TestApp } from './testing.ts';
import { createTestApp, registerClient, signIn } from './testing.ts';

let t: TestApp;

beforeEach(async () => {
  t = await createTestApp();
});

const open = (path: string, cookie = '') => t.app.request(path, { headers: { cookie } });
const read = async (path: string, cookie?: string) => (await open(path, cookie)).text();

describe('the header', () => {
  it('names the person, offers to sign out and marks where they are', async () => {
    const page = await read('/account', signIn(t, { name: 'Grace' }).cookie);
    assert.match(page, /id="app-menu"[\s\S]*Grace[\s\S]*action="\/logout"/);
    assert.match(page, /href="\/account"\s+aria-current="page"/);
  });

  it('leads only admins to the admin pages', async () => {
    assert.doesNotMatch(await read('/account', signIn(t).cookie), /href="\/admin"/);
    const page = await read('/admin', signIn(t, { isAdmin: true }).cookie);
    assert.match(page, /href="\/admin"\s+aria-current="page"/);
  });

  it('has no menu for someone who is not signed in', async () => {
    assert.doesNotMatch(await read('/login'), /<nav/);
  });
});

describe('the app menu', () => {
  it('has the account and the apps the person may use', async () => {
    registerClient(t, 'public', { name: 'Open', homeUrl: 'https://open.example/' });
    registerClient(t, 'public', {
      name: 'Closed',
      homeUrl: 'https://closed.example/',
      access: { kind: 'groups', groupIds: [] },
    });
    const items = await read('/account/apps', signIn(t).cookie);
    assert.match(items, /\/account"[\s\S]*https:\/\/open\.example\//);
    assert.doesNotMatch(items, /closed\.example/);
  });

  it('is for signed-in people only', async () => {
    assert.equal((await open('/account/apps')).status, 302);
  });
});
