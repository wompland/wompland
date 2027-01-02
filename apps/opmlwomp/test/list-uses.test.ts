import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { headerSignIn } from '@wompland/oidc-client/testing';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/db/store.ts';
import { DiscoveryError } from '../src/discover/discover.ts';
import { createApp } from '../src/http/app.ts';

/** Where the lists of these tests are published. */
const ORIGIN = 'http://localhost';
const RIVER = 'https://river.example/r/ann/blogs/';
const READER = 'https://reader.example/';

let womps: Server[];
let store: Store;

beforeEach(() => {
  womps = [];
  store = new Store(':memory:');
});

afterEach(() => {
  mock.restoreAll();
  for (const womp of womps) {
    womp.closeAllConnections();
    womp.close();
  }
});

/** A womp that answers with this, and what it was asked. */
async function startWomp(answer: { uses: unknown[] } | number) {
  const asked: string[] = [];
  const womp = createServer((req, res) => {
    asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    if (typeof answer === 'number') res.writeHead(answer).end();
    else res.end(JSON.stringify(answer));
  });
  womps.push(womp);
  await new Promise<void>((resolve) => womp.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(womp.address() as AddressInfo).port}`, asked };
}

function appWith(env: Record<string, string>, signIn = headerSignIn) {
  return createApp({
    store,
    config: loadConfig({ OPMLWOMP_OPEN: '1', ...env }),
    discover: () => Promise.reject(new DiscoveryError('No feed there.')),
    signIn,
  });
}

type App = ReturnType<typeof appWith>;

const ANN = { 'x-person': '1 ann 100', origin: ORIGIN };

/** Makes a list with the slug `blogs` and gives its id. */
async function newList(app: App): Promise<string> {
  const body = new URLSearchParams({ title: 'Blogs', slug: 'blogs' });
  const response = await app.request('/lists', { method: 'POST', headers: ANN, body });
  return response.headers.get('location')!.split('/').at(-1)!;
}

async function pageOf(app: App, id: string): Promise<string> {
  const response = await app.request(`/lists/${id}`, { headers: ANN });
  assert.equal(response.status, 200);
  return (await response.text()).replace(/\s+/g, ' ');
}

const linksIn = (page: string) =>
  [...page.matchAll(/<a class="link" href="([^"]*)" ?>(Open in [^<]*)<\/a ?>/g)].map(
    ([, url, text]) => [url, text!.trim()],
  );

describe('where a list is used', () => {
  it('is linked on its page, for each womp that uses this list', async () => {
    const id = await newList(appWith({}));
    const riverWomp = await startWomp({
      uses: [
        { title: 'Blogs & <b>', url: RIVER, list: { url: `${ORIGIN}/l/ann/blogs.opml` } },
        { title: 'Other', url: RIVER, list: { url: `${ORIGIN}/l/ann/other.opml` } },
        { title: 'Else', url: RIVER, list: { url: 'https://else.example/l/ann/blogs.opml' } },
      ],
    });
    const readerWomp = await startWomp({ uses: [{ url: READER, list: { id } }] });
    const app = appWith({ RIVERWOMP_URL: riverWomp.url, READERWOMP_URL: readerWomp.url });
    assert.deepEqual(linksIn(await pageOf(app, id)), [
      [RIVER, 'Open in RiverWomp: Blogs &amp; &lt;b&gt;'],
      [READER, 'Open in ReaderWomp'],
    ]);
    assert.deepEqual(riverWomp.asked, [
      'GET /shared/list-uses Bearer riverwomp.list-uses.read for 1',
    ]);
    assert.deepEqual(readerWomp.asked, [
      'GET /shared/list-uses Bearer readerwomp.list-uses.read for 1',
    ]);
  });

  it('is found by an address with a username its owner had before', async () => {
    const id = await newList(appWith({}));
    const { url } = await startWomp({
      uses: [{ title: 'Old', url: RIVER, list: { url: `${ORIGIN}/l/ann/blogs.opml` } }],
    });
    const app = appWith({ RIVERWOMP_URL: url });
    await app.request('/', { headers: { 'x-person': '1 anna 200' } });
    const response = await app.request(`/lists/${id}`, { headers: { 'x-person': '1 anna 200' } });
    assert.match(await response.text(), /Open in RiverWomp: Old/);
  });

  it('is left out for a womp that does not say, while the page and the other links work', async () => {
    mock.method(console, 'error', () => {});
    const id = await newList(appWith({}));
    const bad = { url: 'javascript:alert(1)', list: { id } };
    const readerWomp = await startWomp({ uses: [{ url: READER, list: { id } }] });
    for (const answer of [500, { uses: [bad] }]) {
      const { url } = await startWomp(answer);
      const app = appWith({ RIVERWOMP_URL: url, READERWOMP_URL: readerWomp.url });
      assert.deepEqual(linksIn(await pageOf(app, id)), [[READER, 'Open in ReaderWomp']]);
    }
  });

  it('is not asked without the other womps, or for someone OpmlWomp cannot act for', async () => {
    const id = await newList(appWith({}));
    assert.deepEqual(linksIn(await pageOf(appWith({}), id)), []);
    const { url, asked } = await startWomp({ uses: [{ url: READER, list: { id } }] });
    const alone = { ...headerSignIn, signInGrant: () => Promise.resolve(undefined) };
    assert.deepEqual(linksIn(await pageOf(appWith({ READERWOMP_URL: url }, alone), id)), []);
    assert.deepEqual(asked, []);
  });
});
