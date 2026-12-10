import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { cachingFetch } from './http-cache.ts';
import { Store } from './store.ts';

const LAST_MODIFIED = 'Wed, 09 Dec 2026 10:00:00 GMT';

/** A site whose pages carry validators, counting the full bodies it sends. */
const site = {
  etag: '"v1"',
  fullBodies: 0,
  validatorsSeen: [] as (string | undefined)[],
};

let server: Server;
let origin: string;
let store: Store;

before(async () => {
  server = createServer((request, response) => {
    if (request.url === '/moved') {
      response.writeHead(301, { location: '/etag' }).end();
      return;
    }
    if (request.url === '/etag') {
      site.validatorsSeen.push(request.headers['if-none-match']);
      if (request.headers['if-none-match'] === site.etag) {
        response.writeHead(304).end();
        return;
      }
      site.fullBodies++;
      response.writeHead(200, { etag: site.etag, 'content-type': 'text/html' });
      response.end(`<a href="next">${site.etag}</a>`);
      return;
    }
    if (request.url === '/last-modified') {
      site.validatorsSeen.push(request.headers['if-modified-since']);
      if (request.headers['if-modified-since'] === LAST_MODIFIED) {
        response.writeHead(304).end();
        return;
      }
      site.fullBodies++;
      response.writeHead(200, { 'last-modified': LAST_MODIFIED }).end('dated');
      return;
    }
    site.fullBodies++;
    response.writeHead(200).end('no validators');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

beforeEach(() => {
  store = new Store(':memory:');
  site.etag = '"v1"';
  site.fullBodies = 0;
  site.validatorsSeen = [];
});

afterEach(() => store.close());

describe('cachingFetch', () => {
  it('revalidates with If-None-Match and reuses the cached body on 304', async () => {
    const fetchPage = cachingFetch(store, fetch);
    await (await fetchPage(`${origin}/etag`)).text();
    const second = await fetchPage(`${origin}/etag`);
    assert.equal(second.status, 200);
    assert.equal(await second.text(), '<a href="next">"v1"</a>');
    assert.equal(second.headers.get('content-type'), 'text/html');
    assert.deepEqual(site.validatorsSeen, [undefined, '"v1"']);
    assert.equal(site.fullBodies, 1);
  });

  it('revalidates with If-Modified-Since', async () => {
    const fetchPage = cachingFetch(store, fetch);
    await (await fetchPage(`${origin}/last-modified`)).text();
    assert.equal(await (await fetchPage(`${origin}/last-modified`)).text(), 'dated');
    assert.deepEqual(site.validatorsSeen, [undefined, LAST_MODIFIED]);
    assert.equal(site.fullBodies, 1);
  });

  it('downloads the page again once it changed', async () => {
    const fetchPage = cachingFetch(store, fetch);
    await (await fetchPage(`${origin}/etag`)).text();
    site.etag = '"v2"';
    assert.equal(await (await fetchPage(`${origin}/etag`)).text(), '<a href="next">"v2"</a>');
    assert.equal(site.fullBodies, 2);
  });

  it('answers a revalidated redirect with the URL the page ended up at', async () => {
    const fetchPage = cachingFetch(store, fetch);
    await (await fetchPage(`${origin}/moved`)).text();
    const second = await fetchPage(`${origin}/moved`);
    assert.equal(second.url, `${origin}/etag`);
    assert.equal(site.fullBodies, 1);
  });

  it('does not keep a page that has no validators', async () => {
    const fetchPage = cachingFetch(store, fetch);
    await (await fetchPage(`${origin}/plain`)).text();
    await (await fetchPage(`${origin}/plain`)).text();
    assert.equal(site.fullBodies, 2);
    assert.equal(store.findCachedResponse(`${origin}/plain`), undefined);
  });
});
