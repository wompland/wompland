import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { ClientDocument } from '@wompland/domain';
import type { Client } from '../core/client.ts';
import type { ClientSettings } from './store/clients.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, PKCE_CHALLENGE, registerClient, signIn } from './testing.ts';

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
    assert.notEqual(client.secretHash, null);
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
    assert.match(await pageOf(river), /Nothing to approve/);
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
    assert.match(again, /Nothing was approved/);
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
    publish(RIVER, river);
    const page = await pageOf(river);
    assert.match(page, /Nothing to approve/);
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
