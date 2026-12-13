import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ACCEPT, fetchDocument } from '../src/fetch.ts';
import { isPrivateAddress } from '../src/net/addresses.ts';
import { createOutboundFetch } from '../src/net/outbound.ts';
import { createPostForm } from '../src/push/http.ts';
import { closeConnections } from './support/close-connections.ts';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '::7f00:1',
    '::127.0.0.1',
    '::ffff:0:7f00:1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::a9fe:a9fe',
    '2002:7f00:1::',
    '2002:a9fe:a9fe::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    'fec0::1',
    '64:ff9b:1:7f00:0:1:808:808',
    '3fff::1',
    '2001:2::1',
    '2001:10::1',
    '5f00::1',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    '93.184.216.34',
    '1.1.1.1',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '::ffff:1.1.1.1',
    '::8.8.8.8',
    '64:ff9b::101:101',
    '64:ff9b:1::808:808',
    '2002:5db8:d822::1',
  ])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

let server: ServerType;
let port = 0;

beforeAll(async () => {
  const app = new Hono();
  app.get('/feed.xml', (c) => c.body('<rss/>', 200, { 'content-type': 'application/rss+xml' }));
  app.get('/hop', (c) => c.redirect(`http://127.0.0.2:${port}/feed.xml`));
  await new Promise<void>((resolve) => {
    server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
      port = info.port;
      resolve();
    });
  });
  closeConnections(server);
});
afterAll(() => void server.close());

const limits = (outbound = createOutboundFetch(isPrivateAddress)) => ({
  userAgent: 'test',
  timeoutMs: 2000,
  maxBytes: 1024,
  outbound,
});

describe('outbound requests', () => {
  it('refuses a feed on a private IP literal', async () => {
    const url = `http://127.0.0.1:${port}/feed.xml`;
    const result = await fetchDocument({ url, accept: ACCEPT.feed }, limits());
    expect(result).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('private'),
    });
  });

  it('refuses a hostname that resolves to a private address', async () => {
    const url = `http://localhost:${port}/feed.xml`;
    const result = await fetchDocument({ url, accept: ACCEPT.feed }, limits());
    expect(result).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('private'),
    });
  });

  it('refuses a redirect into a blocked address', async () => {
    const onlySecondLoopback = createOutboundFetch((ip) => ip === '127.0.0.2');
    const url = `http://127.0.0.1:${port}/hop`;
    const result = await fetchDocument({ url, accept: ACCEPT.feed }, limits(onlySecondLoopback));
    expect(result).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('private'),
    });
  });

  it('names the refused host and address', async () => {
    const url = `http://localhost:${port}/feed.xml`;
    const result = await fetchDocument({ url, accept: ACCEPT.feed }, limits());
    expect(result).toMatchObject({
      kind: 'error',
      message: expect.stringMatching(/localhost/),
    });
  });

  it('reports a refused push registration with its reason, not "fetch failed"', async () => {
    const postForm = createPostForm({
      userAgent: 'test',
      fetchTimeoutMs: 2000,
      allowPrivateNetworks: false,
    });
    const outcome = await postForm({
      url: `http://127.0.0.1:${port}/pleaseNotify`,
      form: {},
      accept: 'text/xml',
    });
    expect(outcome).toMatchObject({
      ok: false,
      error: expect.stringContaining('private'),
    });
  });

  it('fetches normally when the policy allows the address', async () => {
    const url = `http://127.0.0.1:${port}/feed.xml`;
    const result = await fetchDocument(
      { url, accept: ACCEPT.feed },
      limits(createOutboundFetch(() => false)),
    );
    expect(result).toMatchObject({ kind: 'ok', body: '<rss/>' });
  });
});
