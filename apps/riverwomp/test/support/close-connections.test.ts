import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { expect, it } from 'vitest';

import { closeConnections } from './close-connections.ts';

it('closes each connection of a plain server and of a Hono one', async () => {
  const plain = closeConnections(createServer((_req, res) => res.writeHead(200).end('ok')));
  await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
  const app = new Hono().get('/', (c) => c.text('ok'));
  const hono = closeConnections(serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }));
  await new Promise((resolve) => hono.once('listening', resolve));
  for (const server of [plain, hono]) {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(res.headers.get('connection')).toBe('close');
    server.close();
  }
});
