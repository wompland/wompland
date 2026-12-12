import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { cachingFetch } from './http-cache.ts';
import { isPublicAddress, publicFetch } from './public-fetch.ts';
import { Store } from './store.ts';

describe('isPublicAddress', () => {
  for (const address of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111']) {
    it(`accepts ${address}`, () => assert.equal(isPublicAddress(address), true));
  }
  for (const address of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.18.0.2',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'fd00::1',
    'fe80::1',
    'fe80::1%eth0',
  ]) {
    it(`refuses ${address}`, () => assert.equal(isPublicAddress(address), false));
  }
});

describe('publicFetch', () => {
  let server: Server;
  let port: number;
  let requests: number;

  before(async () => {
    server = createServer((request, response) => {
      requests++;
      const target = new URL(request.url!, 'http://site.example').searchParams.get('to');
      if (target === null) response.end('hello');
      else response.writeHead(302, { location: target }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(() => (requests = 0));
  after(() => server.close());

  const refused = (host: string) => (error: Error) => {
    assert.equal((error.cause as Error).message, `${host} is not on the public internet`);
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

  // Stands in for a public site: the test server's own address is allowed and nothing else is.
  const onlyTestServer = () => publicFetch((address) => address === '127.0.0.1');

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

  it('still guards when the page cache wraps it', async () => {
    const store = new Store(':memory:');
    const fetch = cachingFetch(store, publicFetch());
    await assert.rejects(fetch(`http://127.0.0.1:${port}/`), refused('127.0.0.1'));
    store.close();
  });
});
