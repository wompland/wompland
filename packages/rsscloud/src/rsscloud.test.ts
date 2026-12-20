import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { rssCloudAt, rssCloudFor, type RssCloud } from './rsscloud.ts';

describe('rssCloudFor', () => {
  it('names the server where readers of a public womp ask to be told', () => {
    const cloud = rssCloudFor('https://opml.wompland.com', 'Womp/1');
    assert.equal(cloud?.pleaseNotifyUrl, 'https://rpc.rsscloud.io/pleaseNotify');
  });

  for (const appUrl of [
    undefined,
    'http://localhost:8791',
    'http://192.168.1.5',
    'http://[::1]:8791',
    'http://my-mac:8791',
  ]) {
    it(`gives none for ${appUrl}`, () => assert.equal(rssCloudFor(appUrl, 'Womp/1'), undefined));
  }
});

describe('linkHeader', () => {
  it('names the hub and the address of the document', () => {
    const cloud = rssCloudFor('https://opml.wompland.com', 'Womp/1');
    assert.equal(
      cloud?.linkHeader('/l/ann/blogs.opml'),
      '<https://rpc.rsscloud.io/websub>; rel="hub", <https://opml.wompland.com/l/ann/blogs.opml>; rel="self"',
    );
  });
});

describe('announceChange', () => {
  let server: Server;
  let reply: { status: number; body: string };
  let pinged: PromiseWithResolvers<{ path: string | undefined; form: string }>;
  let warned: PromiseWithResolvers<string>;
  let cloud: RssCloud;

  beforeEach(async () => {
    reply = { status: 200, body: '{"success":true,"msg":"Thanks for the ping."}' };
    pinged = Promise.withResolvers();
    warned = Promise.withResolvers();
    mock.method(console, 'warn', (message: string) => warned.resolve(message));
    server = createServer((request, response) => {
      let form = '';
      request.on('data', (chunk: Buffer) => (form += chunk.toString()));
      request.on('end', () => {
        pinged.resolve({ path: request.url, form });
        response.writeHead(reply.status).end(reply.body);
      });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    cloud = cloudOn((server.address() as AddressInfo).port);
  });

  afterEach(() => {
    mock.restoreAll();
    server.close();
  });

  const cloudOn = (port: number) =>
    rssCloudAt(`http://127.0.0.1:${port}`, {
      appUrl: 'https://opml.example',
      userAgent: 'Womp/1',
    });

  it('sends the address of the document', async () => {
    cloud.announceChange('/l/ann/blogs.opml');
    const { path, form } = await pinged.promise;
    assert.equal(path, '/ping');
    assert.equal(new URLSearchParams(form).get('url'), 'https://opml.example/l/ann/blogs.opml');
  });

  it('logs why the server refused', async () => {
    reply.body = '{"success":false,"msg":"Cannot read the resource."}';
    cloud.announceChange('/l/ann/blogs.opml');
    assert.match(await warned.promise, /Cannot read the resource\./);
  });

  it('logs an error answer', async () => {
    reply = { status: 503, body: '' };
    cloud.announceChange('/l/ann/blogs.opml');
    assert.match(await warned.promise, /HTTP 503/);
  });

  it('logs a server that cannot be reached', async () => {
    cloudOn(1).announceChange('/l/ann/blogs.opml');
    assert.match(await warned.promise, /rssCloud ping failed/);
  });
});
