import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

import type { Url } from '@wompland/domain';
import { outboundFetchFor } from '@wompland/outbound';

import { documentLoader, RefusedError, UnreachableError } from '../src/discover/document.ts';

describe('documentLoader', () => {
  let server: Server;
  let base: string;

  before(async () => {
    server = createServer((request, response) => {
      if (request.url === '/moved') response.writeHead(302, { location: '/page' }).end();
      else if (request.url === '/page') response.end(`read by ${request.headers['user-agent']}`);
      else if (request.url === '/slow') return;
      else response.writeHead(404).end('missing');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.close();
    server.closeAllConnections();
  });

  const load = (path: string, { allowPrivateNetworks = true, timeout = 5_000 } = {}) =>
    documentLoader({
      outbound: outboundFetchFor({ allowPrivateNetworks }),
      userAgent: 'OpmlWomp/test',
      signal: AbortSignal.timeout(timeout),
    })((base + path) as Url);

  it('follows redirects and says where it ended up', async () => {
    assert.deepEqual(await load('/moved'), {
      url: `${base}/page`,
      ok: true,
      status: 200,
      body: 'read by OpmlWomp/test',
    });
  });

  it('reads error pages', async () => {
    const { ok, status, body } = await load('/nothing');
    assert.deepEqual({ ok, status, body }, { ok: false, status: 404, body: 'missing' });
  });

  it('refuses private addresses', async () => {
    await assert.rejects(load('/page', { allowPrivateNetworks: false }), UnreachableError);
  });

  it('tells a refused connection apart', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    const outbound = outboundFetchFor({ allowPrivateNetworks: true });
    const loader = documentLoader({ outbound, userAgent: 'x', signal: AbortSignal.timeout(5_000) });
    await assert.rejects(loader(`http://127.0.0.1:${port}/` as Url), RefusedError);
  });

  it('gives up in time', async () => {
    await assert.rejects(load('/slow', { timeout: 50 }), UnreachableError);
  });
});
