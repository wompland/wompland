import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createOutboundFetch, ResponseTooLarge } from '@wompland/outbound';
import { cachingFetch } from './http-cache.ts';
import { publicFetch } from './public-fetch.ts';
import { Store } from './store.ts';

const MAX_PAGE_BYTES = 8 * 1024 * 1024;

describe('publicFetch', () => {
  let server: Server;
  let port: number;
  let requests: number;

  before(async () => {
    server = createServer((request, response) => {
      requests++;
      const target = new URL(request.url!, 'http://site.example').searchParams.get('to');
      if (request.url === '/long') response.end(Buffer.alloc(MAX_PAGE_BYTES + 1, 'x'));
      else if (request.url === '/longest') response.end(Buffer.alloc(MAX_PAGE_BYTES, 'x'));
      else if (target === null) response.end('hello');
      else response.writeHead(302, { location: target }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(() => (requests = 0));
  after(() => server.close());

  const refused = (host: string) => (error: Error) => {
    const { message } = error.cause as Error;
    assert.ok(message.startsWith(`Refused to connect to ${host}`), message);
    return true;
  };

  for (const [written, host] of [
    ['127.0.0.1', '127.0.0.1'],
    ['2130706433', '127.0.0.1'],
    ['0x7f.1', '127.0.0.1'],
    ['localhost', 'localhost'],
    ['[::1]', '::1'],
    ['[::ffff:127.0.0.1]', '::ffff:7f00:1'],
  ] as const) {
    it(`refuses http://${written} without connecting`, async () => {
      await assert.rejects(publicFetch()(`http://${written}:${port}/`), refused(host));
      assert.equal(requests, 0);
    });
  }

  // Stands in for a public site: this machine is allowed and nothing else is.
  const THIS_MACHINE = ['127.0.0.1', '::1'];
  const onlyTestServer = () =>
    publicFetch(createOutboundFetch((address) => !THIS_MACHINE.includes(address)));

  it('reads an allowed site, by address or by name', async () => {
    const fetch = onlyTestServer();
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'hello');
    assert.equal(await (await fetch(`http://localhost:${port}/`)).text(), 'hello');
  });

  it('refuses a redirect from an allowed site to a private address', async () => {
    const to = encodeURIComponent('http://169.254.169.254/metadata/v1/');
    await assert.rejects(
      onlyTestServer()(`http://127.0.0.1:${port}/?to=${to}`),
      refused('169.254.169.254'),
    );
    assert.equal(requests, 1);
  });

  it('says where the page was found', async () => {
    const response = await onlyTestServer()(`http://127.0.0.1:${port}/?to=/new`);
    assert.equal(response.url, `http://127.0.0.1:${port}/new`);
  });

  it('reads a page of 8 MB, and fails past that', async () => {
    const fetch = onlyTestServer();
    const longest = await fetch(`http://127.0.0.1:${port}/longest`);
    assert.equal((await longest.text()).length, MAX_PAGE_BYTES);
    const tooLong = await fetch(`http://127.0.0.1:${port}/long`);
    await assert.rejects(tooLong.text(), ResponseTooLarge);
  });

  it('still guards when the page cache wraps it', async () => {
    const store = new Store(':memory:');
    const fetch = cachingFetch(store, publicFetch());
    await assert.rejects(fetch(`http://127.0.0.1:${port}/`), refused('127.0.0.1'));
    store.close();
  });
});
