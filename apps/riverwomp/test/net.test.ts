import { serve, type ServerType } from '@hono/node-server';
import { createOutboundFetch, isPrivateAddress } from '@wompland/outbound';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ACCEPT, fetchDocument } from '../src/fetch.ts';
import { createPostForm } from '../src/push/http.ts';
import { closeConnections } from './support/close-connections.ts';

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
