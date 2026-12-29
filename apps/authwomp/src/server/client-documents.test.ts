import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { beforeEach, describe, it } from 'node:test';
import type { ClientDocument, ClientPublicKey } from '@wompland/domain';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Client } from '../core/client.ts';
import type { ClientId } from '../core/ids.ts';
import type { ClientSettings } from './store/clients.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  ISSUER,
  createTestApp,
  formHeaders,
  PKCE_CHALLENGE,
  registerClient,
  signIn,
} from './testing.ts';

const RIVER = 'https://river.example';
const OPML = 'https://opml.example';
const CALLBACK = `${RIVER}/auth/callback`;

let t: TestApp;
let admin: SignedIn;
/** What each address answers with. An address that is not here cannot be reached. */
let sites: Map<string, () => Response | Promise<Response>>;
let requests: { url: string; init: RequestInit | undefined }[];

beforeEach(async () => {
  sites = new Map();
  requests = [];
  t = await createTestApp({
    outbound: (url, init) => {
      requests.push({ url: String(url), init });
      const site = sites.get(String(url));
      if (site === undefined) throw new TypeError('fetch failed');
      return Promise.resolve(site());
    },
  });
  admin = signIn(t, { name: 'Admin', isAdmin: true });
});

async function get(path: string): Promise<string> {
  return (await t.app.request(path, { headers: { cookie: admin.cookie } })).text();
}

function post(path: string, form: Record<string, string>): Response | Promise<Response> {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(admin.cookie),
    body: new URLSearchParams(form),
  });
}

function publish(address: string, client: Client, fields: Partial<ClientDocument> = {}): void {
  const document: ClientDocument = {
    client_id: client.id,
    client_name: client.name,
    client_uri: `${address}/`,
    redirect_uris: [`${address}/auth/callback`],
    scope: 'openid profile email',
    ...fields,
  };
  sites.set(`${address}/auth/client.json`, () => Response.json(document));
}

const pageOf = ({ id }: Client) => get(`/admin/clients/${id}`);
const reload = ({ id }: Client) => t.store.clients.get(id);

function changesOn(page: string): string {
  const value = /name="changes" value="([^"]*)"/.exec(page)?.[1];
  assert.ok(value, 'the page has nothing to approve');
  return value.replaceAll('&quot;', '"').replaceAll('&amp;', '&');
}

const approve = ({ id }: Client, page: string) =>
  post(`/admin/clients/${id}/approve`, { changes: changesOn(page) });

/** An admin, who may use every app, signs in to this one. */
function visitSignIn({ id }: Client): Response | Promise<Response> {
  const query = new URLSearchParams({
    client_id: id,
    redirect_uri: CALLBACK,
    response_type: 'code',
    scope: 'openid',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
  });
  return t.app.request(`/authorize?${query.toString()}`, { headers: { cookie: admin.cookie } });
}

/** RiverWomp as an admin just added it by its address. */
async function addRiverWomp(): Promise<Client> {
  await post('/admin/clients/by-address', { name: 'RiverWomp', address: RIVER });
  return t.store.clients.list().find(({ name }) => name === 'RiverWomp') ?? assert.fail();
}

/** An app as an admin typed it, with everything it needs approved. */
function typedApp(name: string, address: string, settings: Partial<ClientSettings> = {}): Client {
  return registerClient(t, 'confidential', {
    name,
    redirectUris: [`${address}/auth/callback`],
    homeUrl: `${address}/`,
    ...settings,
  });
}

const typedOpmlWomp = () =>
  typedApp('OpmlWomp', OPML, { api: { destination: 'opmlwomp', address: OPML } });

describe('adding an app by its address', () => {
  it('shows the id and secret once, and approves nothing', async () => {
    const response = await post('/admin/clients/by-address', { name: 'RiverWomp', address: RIVER });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const page = await response.text();
    const [client] = t.store.clients.list();
    assert.ok(client);
    assert.match(page, new RegExp(client.id));
    assert.match(page, /Client secret/);
    assert.equal(client.authentication.kind, 'secret');
    assert.deepEqual(client.redirectUris, []);
    assert.equal(client.homeUrl, undefined);
    assert.deepEqual(client.access, { kind: 'groups', groupIds: [] });
  });

  it('gives nothing in the document any effect before an admin approves it', async () => {
    typedOpmlWomp();
    const river = await addRiverWomp();
    publish(RIVER, river, {
      logo_uri: `${RIVER}/favicon.svg`,
      scope: 'openid opmlwomp.titles.read offline_access',
    });
    const page = await pageOf(river);
    assert.match(page, /RiverWomp asks for this/);
    assert.deepEqual(reload(river), river);
    assert.equal((await visitSignIn(river)).status, 400);
    await approve(river, page);
    assert.equal((await visitSignIn(river)).status, 302);
  });

  it('saves exactly what the page showed', async () => {
    typedOpmlWomp();
    const river = await addRiverWomp();
    publish(RIVER, river, {
      logo_uri: `${RIVER}/favicon.svg`,
      scope: 'openid opmlwomp.titles.read offline_access',
    });
    const page = await pageOf(river);
    assert.match(page, /sign in and go back to[^/]*https:\/\/river\.example\/auth\/callback/);
    assert.match(page, /In OpmlWomp:<\/strong> See the names and addresses of your lists/);
    assert.equal((await approve(river, page)).status, 302);
    assert.deepEqual(reload(river), {
      ...river,
      redirectUris: [CALLBACK],
      homeUrl: `${RIVER}/`,
      logoUrl: `${RIVER}/favicon.svg`,
      mayAskFor: ['opmlwomp.titles.read'],
      mayConnect: true,
    });
    assert.match(await pageOf(river), /Nothing to review/);
  });

  it('is part of WompLand only once an admin says so, and stays so when more is approved', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river);
    assert.doesNotMatch(await pageOf(river), /name="part_of_wompland"\s+checked/);
    await post(`/admin/clients/${river.id}/access`, { access: 'everyone', part_of_wompland: 'on' });
    const page = await pageOf(river);
    assert.match(page, /name="part_of_wompland"\s+checked/);
    await approve(river, page);
    assert.equal(reload(river).isPartOfWompLand, true);
  });

  it('shows the first home page for approval, because it puts the app in the menu', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river);
    assert.match(await pageOf(river), /Be in the app menu/);
  });

  it('offers an API at the address of the document', async () => {
    await post('/admin/clients/by-address', { name: 'OpmlWomp', address: `${OPML}/` });
    const opml = t.store.clients.list()[0] ?? assert.fail();
    publish(OPML, opml, { wompland_api: 'opmlwomp' });
    await approve(opml, await pageOf(opml));
    assert.deepEqual(reload(opml).api, { destination: 'opmlwomp', address: OPML });
  });

  it('offers what RiverWomp allows only once RiverWomp has an API here', async () => {
    const river = await addRiverWomp();
    const opml = typedApp('OpmlWomp', OPML);
    publish(OPML, opml, { scope: 'openid riverwomp.lists.notify' });
    await post(`/admin/clients/${opml.id}/address`, { address: OPML });
    assert.match(await pageOf(opml), /RiverWomp is not set up here/);
    publish(RIVER, river, { wompland_api: 'riverwomp' });
    await approve(river, await pageOf(river));
    assert.deepEqual(reload(river).api, { destination: 'riverwomp', address: RIVER });
    await approve(opml, await pageOf(opml));
    assert.deepEqual(reload(opml).mayAskFor, ['riverwomp.lists.notify']);
  });

  it('offers what AuthWomp itself allows without any other womp', async () => {
    const site = await addRiverWomp();
    publish(RIVER, site, { scope: 'openid authwomp.people.email' });
    const page = await pageOf(site);
    assert.match(page, /In AuthWomp:/);
    await approve(site, page);
    assert.deepEqual(reload(site).mayAskFor, ['authwomp.people.email']);
  });

  const refusals: [string, Record<string, string>, RegExp][] = [
    ['no address', { address: '' }, /Address is missing/],
    ['an address with a path', { address: `${RIVER}/app` }, /nothing after/],
    ['an http address', { address: 'http://river.example' }, /https/],
    ['no name', { name: '' }, /name/],
    ['a name that another app has', { name: 'opmlwomp' }, /Another app is named OpmlWomp/],
  ];
  for (const [what, change, message] of refusals) {
    it(`refuses ${what}`, async () => {
      typedOpmlWomp();
      const form = { name: 'RiverWomp', address: RIVER, ...change };
      const response = await post('/admin/clients/by-address', form);
      assert.equal(response.status, 400);
      assert.match(await response.text(), message);
      assert.equal(t.store.clients.list().length, 1);
    });
  }

  it('refuses an address that another app has', async () => {
    await addRiverWomp();
    const response = await post('/admin/clients/by-address', { name: 'Copy', address: RIVER });
    assert.match(await response.text(), /RiverWomp already has this address/);
  });
});

describe('approving when something changed while the page was open', () => {
  /** Opens the page, lets `change` happen, and sends the form of the old page. */
  async function approveAfter(river: Client, change: () => unknown): Promise<string> {
    const page = await pageOf(river);
    await change();
    const before = reload(river);
    const response = await approve(river, page);
    assert.equal(response.status, 409);
    assert.deepEqual(reload(river), before);
    const again = await response.text();
    assert.match(again, /Nothing was saved/);
    return again;
  }

  it('shows the page again when a newer document was read', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river);
    const again = await approveAfter(river, () => {
      publish(RIVER, river, { scope: 'openid offline_access' });
      return pageOf(river);
    });
    assert.match(again, /Keep a connection/);
  });

  it('shows the page again when only the approved settings changed', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river);
    await approveAfter(river, () =>
      t.store.clients.update(river.id, { ...river, homeUrl: `${RIVER}/` }),
    );
  });

  it('shows the page again when the womp it asks something of was removed', async () => {
    const opml = typedOpmlWomp();
    const river = await addRiverWomp();
    publish(RIVER, river, { scope: 'openid opmlwomp.titles.read' });
    const again = await approveAfter(river, () => t.store.clients.delete(opml.id));
    assert.match(again, /OpmlWomp is not set up here/);
  });

  it('shows the page again when another app took the name', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river, { client_name: 'River' });
    const again = await approveAfter(river, () => typedApp('River', OPML));
    assert.match(again, /Another app is named River/);
  });

  it('keeps who may use the app when that changed meanwhile', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river);
    const page = await pageOf(river);
    await post(`/admin/clients/${river.id}/access`, { access: 'everyone' });
    assert.equal((await approve(river, page)).status, 302);
    assert.deepEqual(reload(river).access, { kind: 'everyone' });
  });
});

describe('a document that cannot be used', () => {
  async function pageWith(site: () => Response | Promise<Response>): Promise<string> {
    const river = await addRiverWomp();
    publish(RIVER, river);
    await approve(river, await pageOf(river));
    const approved = reload(river);
    sites.set(`${RIVER}/auth/client.json`, site);
    const page = await pageOf(river);
    assert.deepEqual(reload(river), approved);
    assert.match(page, /has not been able to use/);
    return page;
  }

  const other = { client_name: 'X', client_uri: `${RIVER}/`, redirect_uris: [CALLBACK], scope: '' };
  const cases: [string, () => Response | Promise<Response>, RegExp][] = [
    ['is missing', () => new Response('', { status: 404 }), /answered 404/],
    ['redirects', () => Response.redirect('https://evil.example/', 302), /answered 302/],
    ['is not JSON', () => new Response('<html>'), /not JSON/],
    ['is too large', () => new Response('x'.repeat(16 * 1024 + 1)), /larger than 16 KB/],
    ['is for another app', () => Response.json({ client_id: 'x', ...other }), /another client id/],
    ['cannot be reached', () => Promise.reject(new TypeError('fetch failed')), /not be reached/],
    [
      'is too slow',
      () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      /within 5 seconds/,
    ],
  ];
  for (const [what, site, message] of cases) {
    it(`changes nothing and says why when it ${what}`, async () => {
      assert.match(await pageWith(site), message);
    });
  }

  it('is fetched without following redirects, and with a time limit', async () => {
    const river = await addRiverWomp();
    await pageOf(river);
    assert.equal(requests.at(-1)?.url, `${RIVER}/auth/client.json`);
    assert.equal(requests.at(-1)?.init?.redirect, 'manual');
    assert.ok(requests.at(-1)?.init?.signal);
  });

  it('is refused when another app already offers its API', async () => {
    typedOpmlWomp();
    const river = await addRiverWomp();
    publish(RIVER, river, { wompland_api: 'opmlwomp' });
    const page = await pageOf(river);
    assert.match(page, /OpmlWomp already offers the API opmlwomp/);
    assert.doesNotMatch(page, /Approve<\/button>|name="changes"/);
  });

  it('says since when, and stops saying so once it can be used again', async () => {
    const river = await addRiverWomp();
    await pageOf(river);
    t.clock.advance(3 * 60 * 60 * 1000);
    assert.match(await pageOf(river), /since\s+2026-01-01 00:00 UTC/);
    publish(RIVER, river);
    assert.doesNotMatch(await pageOf(river), /has not been able/);
  });
});

describe('a document that asks for what is not here', () => {
  it('says that a womp is not set up, and lets the rest be approved', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river, { scope: 'openid opmlwomp.titles.read' });
    const page = await pageOf(river);
    assert.match(page, /OpmlWomp is not set up here/);
    await approve(river, page);
    assert.deepEqual(reload(river).redirectUris, [CALLBACK]);
    assert.deepEqual(reload(river).mayAskFor, []);
  });

  it('shows a scope that this AuthWomp does not know, and lets the rest be approved', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river, { scope: 'openid readerwomp.new' });
    const page = await pageOf(river);
    assert.match(page, /does not know[\s\S]*readerwomp\.new/);
    await approve(river, page);
    assert.deepEqual(reload(river).redirectUris, [CALLBACK]);
  });
});

describe('giving an app that exists an address', () => {
  it('keeps its id, secret, access, sign-ins and connections', async () => {
    const river = typedApp('RiverWomp', RIVER, { mayConnect: true });
    const userId = signIn(t).user.id;
    const { store } = t;
    const grant = { clientId: river.id, userId, codeHash: 'code' };
    const signedIn = store.grants.createRefreshToken({
      ...grant,
      scopes: ['openid'],
      wompScopes: [],
      authTime: 0,
    });
    const connected = store.connections.connect({ ...grant, wompScopes: [] });
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    publish(RIVER, river, { scope: 'openid offline_access' });
    const page = await pageOf(river);
    assert.match(page, /Nothing to review/);
    assert.deepEqual(reload(river), river);
    assert.ok(store.grants.findRefreshToken(signedIn));
    assert.ok(store.connections.findByToken(connected));
  });

  it('is not for a public app', async () => {
    const page = registerClient(t, 'public', { name: 'Homepage' });
    const response = await post(`/admin/clients/${page.id}/address`, { address: RIVER });
    assert.equal(response.status, 400);
    assert.doesNotMatch(await pageOf(page), /Let the app describe itself/);
  });

  it('goes back to the form when the address is cleared, with everything approved', async () => {
    const river = typedApp('RiverWomp', RIVER);
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    await post(`/admin/clients/${river.id}/address`, { address: '' });
    assert.match(await pageOf(river), /name="redirect_uris"/);
    assert.deepEqual(reload(river), river);
  });

  it('shows what the app may do even when nobody can sign in to it', async () => {
    const river = typedApp('RiverWomp', RIVER, {
      redirectUris: [],
      mayAskFor: ['opmlwomp.titles.read'],
      mayConnect: true,
    });
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    const page = await pageOf(river);
    assert.match(page, /nobody can sign in/);
    assert.match(page, /opmlwomp\.titles\.read/);
    assert.match(page, /Keep a connection/);
  });

  it('does not let an old form overwrite what was approved', async () => {
    const river = typedApp('RiverWomp', RIVER);
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    await post(`/admin/clients/${river.id}`, { name: 'Old', redirect_uris: CALLBACK });
    assert.equal(reload(river).name, 'RiverWomp');
  });

  it('asks for the new addresses when the app moves', async () => {
    const river = typedApp('RiverWomp', RIVER);
    const moved = 'https://moved.example';
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    await post(`/admin/clients/${river.id}/address`, { address: moved });
    publish(moved, river);
    await approve(river, await pageOf(river));
    assert.deepEqual(reload(river).redirectUris, [CALLBACK, `${moved}/auth/callback`]);
  });
});

describe('the form where an admin types the settings', () => {
  it('offers only the scopes of womps that are here, and those the app has', async () => {
    assert.doesNotMatch(await get('/admin/clients/new/form'), /titles\.read/);
    typedOpmlWomp();
    const form = await get('/admin/clients/new/form');
    assert.match(form, /value="opmlwomp\.titles\.read"/);
    assert.doesNotMatch(form, /value="tubewomp\.titles\.read"/);
    const river = typedApp('RiverWomp', RIVER, { mayAskFor: ['tubewomp.titles.read'] });
    assert.match(await pageOf(river), /value="tubewomp\.titles\.read"\s+checked/);
  });

  it('refuses the name of another app', async () => {
    typedOpmlWomp();
    const river = typedApp('RiverWomp', RIVER);
    const form = { name: 'OpmlWomp', redirect_uris: CALLBACK };
    for (const path of ['/admin/clients', `/admin/clients/${river.id}`]) {
      const response = await post(path, form);
      assert.equal(response.status, 400);
      assert.match(await response.text(), /Another app is named OpmlWomp/);
    }
  });
});

describe('a document that changes', () => {
  /** RiverWomp, with everything in its first document approved. */
  async function approvedRiverWomp(fields: Partial<ClientDocument> = {}): Promise<Client> {
    if (t.store.clients.findByApiAddress(OPML) === undefined) typedOpmlWomp();
    const river = await addRiverWomp();
    publish(RIVER, river, { ...FULL, ...fields });
    await approve(river, await pageOf(river));
    return reload(river);
  }

  const FULL = {
    logo_uri: `${RIVER}/favicon.svg`,
    scope: 'openid opmlwomp.titles.read offline_access',
  };

  const takeAwayForms = (page: string) =>
    [...page.matchAll(/name="item" value="([^"]*)"/g)].map(([, item = '']) =>
      item.replaceAll('&quot;', '"'),
    );
  const takeAway = ({ id }: Client, item: string) =>
    post(`/admin/clients/${id}/take-away`, { item });

  const readAll = () => t.clientDocuments.readAll();

  /** What was logged while `act` ran. */
  async function logged(test: TestContext, act: () => Promise<unknown>): Promise<string> {
    const lines: string[] = [];
    for (const level of ['info', 'warn'] as const) {
      test.mock.method(console, level, (line: string) => void lines.push(line));
    }
    await act();
    test.mock.restoreAll();
    return lines.join('\n');
  }

  it('is read every day, and then listed and logged as something to review', async (test) => {
    const river = await approvedRiverWomp({ scope: 'openid' });
    assert.doesNotMatch(await logged(test, readAll), /review/);
    assert.doesNotMatch(await get('/admin'), /Something to review/);
    publish(RIVER, river, FULL);
    assert.match(await logged(test, readAll), /RiverWomp has something to review in \/admin/);
    assert.match(await get('/admin'), /Something to review/);
    assert.deepEqual(reload(river), river);
  });

  it('is read when an admin opens the list, which names each app that waits', async () => {
    const river = await approvedRiverWomp({ scope: 'openid' });
    assert.doesNotMatch(await get('/admin'), /Waiting for your approval/);
    publish(RIVER, river, FULL);
    const page = await get('/admin');
    assert.match(page, /Waiting for your approval/);
    assert.match(page, /Review RiverWomp/);
  });

  it('does not keep the list waiting for more than 2 seconds', async (test) => {
    const river = await approvedRiverWomp();
    const asked = Promise.withResolvers<void>();
    sites.set(`${RIVER}/auth/client.json`, () => {
      asked.resolve();
      return new Promise(() => {});
    });
    test.mock.timers.enable({ apis: ['setTimeout'] });
    const page = get('/admin');
    await asked.promise;
    test.mock.timers.tick(2_000);
    assert.match(await page, new RegExp(river.name));
  });

  it('may have the name of an agent', async () => {
    const river = await approvedRiverWomp();
    registerClient(t, 'public', {
      id: 'https://agent.example/client.json' as ClientId,
      name: river.name,
    });
    assert.doesNotMatch(await pageOf(river), /Another app is named/);
    assert.match(await pageOf(river), /Nothing to review/);
  });

  it('applies another logo or home page on its own site by itself', async () => {
    const river = await approvedRiverWomp();
    publish(RIVER, river, { ...FULL, logo_uri: `${RIVER}/new.svg`, client_uri: `${RIVER}/home` });
    await readAll();
    assert.deepEqual(reload(river), {
      ...river,
      logoUrl: `${RIVER}/new.svg`,
      homeUrl: `${RIVER}/home`,
    });
  });

  it('lets a home page wait when the approved one is on another site', async () => {
    const river = typedApp('RiverWomp', 'https://old.example');
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    publish(RIVER, river);
    assert.match(await pageOf(river), /Now: https:\/\/old\.example\//);
    assert.deepEqual(reload(river), river);
  });

  it('lets a new name, redirect URI, scope and connection wait', async () => {
    const river = await approvedRiverWomp({ scope: 'openid' });
    publish(RIVER, river, {
      ...FULL,
      client_name: 'River',
      redirect_uris: [CALLBACK, `${RIVER}/new`],
    });
    const page = await pageOf(river);
    assert.deepEqual(reload(river), river);
    const kinds = (JSON.parse(changesOn(page)) as { kind: string }[]).map(({ kind }) => kind);
    assert.deepEqual(kinds, ['name', 'redirect', 'scope', 'connection']);
  });

  it('keeps what it no longer lists until an admin takes it away', async () => {
    const river = await approvedRiverWomp();
    const callback = `${RIVER}/new`;
    publish(RIVER, river, { logo_uri: FULL.logo_uri, scope: 'openid', redirect_uris: [callback] });
    await approve(river, await pageOf(river));
    assert.deepEqual(reload(river), { ...river, redirectUris: [CALLBACK, callback] });
    assert.match(await get('/admin'), /Something to review/);

    const page = await pageOf(river);
    assert.match(page, /RiverWomp no longer asks for this/);
    const items = takeAwayForms(page);
    assert.equal(items.length, 3);
    for (const item of items) assert.equal((await takeAway(river, item)).status, 302);
    assert.deepEqual(reload(river), {
      ...river,
      redirectUris: [callback],
      mayAskFor: [],
      mayConnect: false,
    });
    assert.match(await pageOf(river), /Nothing to review/);
  });

  it('keeps an API it no longer lists until an admin takes it away', async () => {
    const opml = typedOpmlWomp();
    await post(`/admin/clients/${opml.id}/address`, { address: OPML });
    publish(OPML, opml);
    const [item = ''] = takeAwayForms(await pageOf(opml));
    assert.deepEqual(reload(opml).api, opml.api);
    await takeAway(opml, item);
    assert.equal(reload(opml).api, undefined);
  });

  it('takes nothing away that the app asks for again', async () => {
    const river = await approvedRiverWomp();
    publish(RIVER, river, { ...FULL, scope: 'openid' });
    const [item = ''] = takeAwayForms(await pageOf(river));
    publish(RIVER, river, FULL);
    await readAll();
    assert.equal((await takeAway(river, item)).status, 409);
    assert.deepEqual(reload(river), river);
  });

  it('is read again before anything is taken away', async () => {
    const river = await approvedRiverWomp();
    publish(RIVER, river, { ...FULL, scope: 'openid' });
    const [item = ''] = takeAwayForms(await pageOf(river));
    publish(RIVER, river, FULL);
    assert.equal((await takeAway(river, item)).status, 409);
    assert.deepEqual(reload(river), river);
  });

  it('warns before the last redirect URI is taken away', async () => {
    const river = await approvedRiverWomp();
    const both = { ...FULL, redirect_uris: [`${RIVER}/new`] };
    publish(RIVER, river, both);
    const page = await pageOf(river);
    assert.match(page, /Without it nobody can sign in/);
    await approve(river, page);
    assert.doesNotMatch(await pageOf(river), /Without it nobody can sign in/);
  });

  /** Starts reading the document as it is now. The answer arrives when the returned function runs. */
  async function slowRead(river: Client): Promise<() => Promise<unknown>> {
    const site = sites.get(`${RIVER}/auth/client.json`) ?? assert.fail();
    const gate = Promise.withResolvers<undefined>();
    sites.set(`${RIVER}/auth/client.json`, async () => {
      await gate.promise;
      return site();
    });
    const page = pageOf(river);
    await new Promise(setImmediate);
    t.clock.ms += 1000;
    return () => {
      gate.resolve(undefined);
      return page;
    };
  }

  it('is not replaced by an older one that arrives later', async () => {
    const river = await approvedRiverWomp();
    const finish = await slowRead(river);
    publish(RIVER, river, { ...FULL, logo_uri: `${RIVER}/new.svg` });
    await pageOf(river);
    await finish();
    assert.equal(reload(river).logoUrl, `${RIVER}/new.svg`);
    assert.match(t.store.clientDocuments.find(river.id)?.text ?? '', /new\.svg/);
  });

  it('applies nothing when the address changed while it was read', async () => {
    const river = await approvedRiverWomp();
    const finish = await slowRead(river);
    const elsewhere = 'https://elsewhere.example';
    await post(`/admin/clients/${river.id}/address`, { address: elsewhere });
    publish(elsewhere, river, { logo_uri: `${elsewhere}/favicon.svg` });
    await pageOf(river);
    await finish();
    assert.deepEqual(reload(river), river);
  });

  it('needs no new approval after going back and then forward, but logs both', async (test) => {
    const river = await approvedRiverWomp();
    publish(RIVER, river, { ...FULL, scope: 'openid' });
    const back = await logged(test, readAll);
    assert.match(back, /RiverWomp \(.*\) no longer lists the scope opmlwomp\.titles\.read/);
    assert.match(back, /no longer lists the scope offline_access/);
    publish(RIVER, river, FULL);
    const forward = await logged(test, readAll);
    assert.match(forward, /now lists the scope opmlwomp\.titles\.read/);
    assert.doesNotMatch(forward, /review/);
    assert.match(await pageOf(river), /Nothing to review/);
    assert.deepEqual(reload(river), river);
  });

  it('that cannot be used is logged on one line, and shown in the list', async (test) => {
    const river = await approvedRiverWomp();
    publish(RIVER, river, { client_id: 'x\ny' });
    const lines = await logged(test, readAll);
    assert.match(lines, /The document of RiverWomp cannot be used since .*another client id, x y/);
    assert.match(await get('/admin'), /Not read since 2026-01-01 00:00 UTC/);
    assert.deepEqual(reload(river), river);
  });

  it('keeps every permission of an app that nobody uses for a year', async () => {
    const river = await approvedRiverWomp();
    for (let day = 0; day < 365; day += 73) {
      t.clock.advance(73 * 24 * 60 * 60_000);
      await readAll();
    }
    admin = signIn(t, { isAdmin: true });
    assert.deepEqual(reload(river), river);
    assert.doesNotMatch(await get('/admin'), /Something to review/);
  });

  it('does not count a womp that is not here as something to review, until it is', async () => {
    const river = await addRiverWomp();
    publish(RIVER, river, { scope: 'openid opmlwomp.titles.read' });
    await approve(river, await pageOf(river));
    assert.doesNotMatch(await get('/admin'), /Something to review/);
    typedOpmlWomp();
    assert.match(await get('/admin'), /Something to review/);
  });
});

describe('an app that has its own key', () => {
  const OWN_ID = `${RIVER}/auth/client.json`;
  let key: KeyPair;

  interface KeyPair {
    privateKey: CryptoKey;
    published: ClientPublicKey;
  }

  async function newKey(): Promise<KeyPair> {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    return { privateKey, published: (await exportJWK(publicKey)) as ClientPublicKey };
  }

  beforeEach(async () => {
    key = await newKey();
  });

  const withKeys = (...keys: KeyPair[]) => ({
    jwks: { keys: keys.map(({ published }) => published) },
  });

  /** RiverWomp as it is after an admin typed its name and address, with its own id. */
  async function addWithKey(): Promise<Client> {
    publish(RIVER, { id: OWN_ID, name: 'RiverWomp' } as Client, withKeys(key));
    const response = await post('/admin/clients/by-address', { name: 'RiverWomp', address: RIVER });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `/admin/clients/${encodeURIComponent(OWN_ID)}`);
    return t.store.clients.get(OWN_ID);
  }

  /** Why AuthWomp refuses a request that proves itself this way. It knows no such refresh token. */
  async function refusal(proof: Record<string, string>): Promise<unknown> {
    const response = await t.app.request('/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'x', ...proof }),
    });
    return ((await response.json()) as { error: unknown }).error;
  }
  const KNOWN = 'invalid_grant';
  const NOT_KNOWN = 'invalid_client';

  async function signedBy({ privateKey }: KeyPair, id: string): Promise<Record<string, string>> {
    const now = Math.floor(t.clock.ms / 1000);
    const jwt = new SignJWT({ iss: id, sub: id, aud: ISSUER, exp: now + 60 });
    return {
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: await jwt.setProtectedHeader({ alg: 'ES256' }).sign(privateKey),
    };
  }
  const withSecret = ({ id }: Client) => ({ client_id: id, client_secret: CLIENT_SECRET });
  const adminPage = ({ id }: Client) => get(`/admin/clients/${encodeURIComponent(id)}`);
  const approveIt = ({ id }: Client, page: string) =>
    post(`/admin/clients/${encodeURIComponent(id)}/approve`, { changes: changesOn(page) });

  it('is added without an id or secret from AuthWomp, and works once it is approved', async () => {
    const river = await addWithKey();
    assert.equal(await refusal(await signedBy(key, OWN_ID)), NOT_KNOWN);
    await approveIt(river, await adminPage(river));
    assert.equal(await refusal(await signedBy(key, OWN_ID)), KNOWN);
    assert.equal((await visitSignIn(river)).status, 302);
    assert.match(await adminPage(river), /Nothing to review/);
  });

  it('gets an id and secret when it is not running yet', async () => {
    const response = await post('/admin/clients/by-address', { name: 'RiverWomp', address: RIVER });
    assert.match(await response.text(), /Client secret/);
  });

  it('cannot take the id of an app that moved away', async () => {
    const river = await addWithKey();
    const path = `/admin/clients/${encodeURIComponent(river.id)}/address`;
    await post(path, { address: 'https://elsewhere.example' });
    const response = await post('/admin/clients/by-address', { name: 'Copy', address: RIVER });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /RiverWomp already has the client ID/);
  });

  it('cannot end its secret while its document cannot be read, as after going back', async () => {
    const river = typedApp('RiverWomp', RIVER);
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    publish(RIVER, river, withKeys(key));
    const before = await pageOf(river);
    sites.clear();
    assert.doesNotMatch(await pageOf(river), /its own key/);
    assert.equal((await approve(river, before)).status, 409);
    assert.equal(await refusal(withSecret(river)), KNOWN);
  });

  it('keeps its secret until an admin approves the key, and then has only the key', async () => {
    const river = typedApp('RiverWomp', RIVER);
    await post(`/admin/clients/${river.id}/address`, { address: RIVER });
    publish(RIVER, river, withKeys(key));
    const page = await pageOf(river);
    assert.match(page, /Now: its secret, which then stops working/);
    assert.equal(await refusal(withSecret(river)), KNOWN);
    assert.equal(await refusal(await signedBy(key, river.id)), NOT_KNOWN);
    await approve(river, page);
    assert.equal(await refusal(withSecret(river)), NOT_KNOWN);
    assert.equal(await refusal(await signedBy(key, river.id)), KNOWN);
  });

  it('changes over to a new key, and loses the old one only when an admin takes it away', async () => {
    const river = await addWithKey();
    await approveIt(river, await adminPage(river));
    const next = await newKey();
    publish(RIVER, river, withKeys(next, key));
    const page = await adminPage(river);
    assert.equal(await refusal(await signedBy(next, OWN_ID)), NOT_KNOWN);
    await approveIt(river, page);
    assert.equal(await refusal(await signedBy(next, OWN_ID)), KNOWN);

    publish(RIVER, river, withKeys(next));
    const item = /name="item" value="([^"]*)"/.exec(await adminPage(river))?.[1] ?? assert.fail();
    assert.equal(await refusal(await signedBy(key, OWN_ID)), KNOWN);
    await post(`/admin/clients/${encodeURIComponent(OWN_ID)}/take-away`, {
      item: item.replaceAll('&quot;', '"'),
    });
    assert.equal(await refusal(await signedBy(key, OWN_ID)), NOT_KNOWN);
    assert.equal(await refusal(await signedBy(next, OWN_ID)), KNOWN);
  });

  it('goes back to a secret, which ends the key', async () => {
    const river = await addWithKey();
    await approveIt(river, await adminPage(river));
    const response = await post(`/admin/clients/${encodeURIComponent(OWN_ID)}/secret`, {});
    const secret = /break-all">([\w-]{43})</.exec(await response.text())?.[1] ?? assert.fail();
    assert.equal(await refusal({ client_id: OWN_ID, client_secret: secret }), KNOWN);
    assert.equal(await refusal(await signedBy(key, OWN_ID)), NOT_KNOWN);
  });

  it('proves itself in one way at a time, and says which way', async () => {
    const river = await addWithKey();
    const proof = await signedBy(key, OWN_ID);
    assert.equal(await refusal({ ...proof, ...withSecret(river) }), 'invalid_request');
    assert.equal(await refusal({ ...proof, client_assertion_type: 'other' }), 'invalid_request');
  });

  it('is not known by a statement that names it in a strange way', async () => {
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
    const proof = await signedBy(key, OWN_ID);
    for (const sub of [{ a: 1 }, ['x'], 1, null]) {
      const assertion = `${encode({ alg: 'ES256' })}.${encode({ sub })}.AAAA`;
      assert.equal(await refusal({ ...proof, client_assertion: assertion }), NOT_KNOWN);
    }
  });
});
