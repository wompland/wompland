import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPostForm, MAX_REPLY_BYTES } from '../src/push/http.ts';
import { closeConnections } from './support/close-connections.ts';

let server: Server;
let url: string;
let reply: { status: number; body: string };

beforeAll(async () => {
  server = createServer((_req, res) => void res.writeHead(reply.status).end(reply.body));
  closeConnections(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hub`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const post = createPostForm({
  userAgent: 'River test',
  fetchTimeoutMs: 5_000,
  allowPrivateNetworks: true,
});
const send = () => post({ url, form: { a: 'b' }, accept: '*/*' });

describe('a push reply', () => {
  it('keeps the start of a short refusal', async () => {
    reply = { status: 404, body: 'No hub here.' };
    expect(await send()).toEqual({ ok: false, error: 'HTTP 404: No hub here.' });
  });

  it('keeps the status of a refusal too long to read', async () => {
    reply = { status: 404, body: '<html>'.padEnd(MAX_REPLY_BYTES + 1, 'x') };
    expect(await send()).toEqual({ ok: false, error: 'HTTP 404' });
  });

  it('refuses an answer too long to read', async () => {
    reply = { status: 200, body: 'x'.repeat(MAX_REPLY_BYTES + 1) };
    expect(await send()).toEqual({
      ok: false,
      error: `Response larger than ${MAX_REPLY_BYTES} bytes`,
    });
  });
});
