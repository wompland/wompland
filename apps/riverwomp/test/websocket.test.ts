import net, { type AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { openStore } from '../src/db/store.ts';
import { createApp } from '../src/http/app.ts';
import type { FeedRecord } from '../src/types.ts';
import { openConfig } from './support/config.ts';

const KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const HANDSHAKE: Record<string, string> = {
  Host: 'river.example',
  Upgrade: 'websocket',
  Connection: 'Upgrade',
  'Sec-WebSocket-Version': '13',
  'Sec-WebSocket-Key': KEY,
};

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

async function listen() {
  const noop = async () => {};
  const { app, websocket, broadcast } = createApp({
    store: openStore(':memory:'),
    config: openConfig({}),
    push: {
      routes: new Hono(),
      syncList: noop,
      syncFeed: noop,
      drop: noop,
      renewDue: noop,
    },
    syncLists: () => {},
    readList: () => Promise.resolve(),
    readNewFeed: () => Promise.resolve(),
    listChanged: () => {},
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1', websocket });
  await new Promise((resolve) => server.once('listening', resolve));
  cleanup.push(() => server.close());
  return { broadcast, port: (server.address() as AddressInfo).port };
}

/** Sends one raw request and keeps the socket, so a test can go on to read or stall it. */
function request(port: number, headers: Record<string, string>, method = 'GET') {
  const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}`);
  const socket = net.connect(port, '127.0.0.1', () =>
    socket.write(`${method} /_ws/ HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`),
  );
  cleanup.push(() => socket.destroy());
  const head = new Promise<string>((resolve) => {
    socket.once('data', (chunk) => resolve(chunk.toString('latin1')));
  });
  return { socket, head };
}

async function answerTo(port: number, headers: Record<string, string>, method = 'GET') {
  const head = await request(port, headers, method).head;
  return {
    status: head.split('\r\n')[0],
    // What follows the response head. `ws` explains its own refusals there.
    body: head.split('\r\n\r\n')[1],
  };
}

const without = (name: string) =>
  Object.fromEntries(Object.entries(HANDSHAKE).filter(([key]) => key !== name));

describe('websocket handshake', () => {
  it('upgrades a well-formed handshake', async () => {
    const { port } = await listen();

    const { status } = await answerTo(port, HANDSHAKE);

    expect(status).toBe('HTTP/1.1 101 Switching Protocols');
  });

  it.each<[string, Record<string, string>, string?]>([
    ['a key that is not base64', { ...HANDSHAKE, 'Sec-WebSocket-Key': 'bad' }],
    ['a key of the wrong length', { ...HANDSHAKE, 'Sec-WebSocket-Key': 'AAAA' }],
    ['a key with no padding', { ...HANDSHAKE, 'Sec-WebSocket-Key': 'A'.repeat(24) }],
    ['a key sent twice', { ...HANDSHAKE, 'Sec-WebSocket-Key': `${KEY}, ${KEY}` }],
    ['no key', without('Sec-WebSocket-Key')],
    ['an empty key', { ...HANDSHAKE, 'Sec-WebSocket-Key': '' }],
    ['an old protocol version', { ...HANDSHAKE, 'Sec-WebSocket-Version': '8' }],
    ['no protocol version', without('Sec-WebSocket-Version')],
    ['another upgrade', { ...HANDSHAKE, Upgrade: 'h2c' }],
    ['a subprotocol', { ...HANDSHAKE, 'Sec-WebSocket-Protocol': 'chat' }],
    ['a malformed subprotocol', { ...HANDSHAKE, 'Sec-WebSocket-Protocol': 'a,,b' }],
    ['an empty subprotocol', { ...HANDSHAKE, 'Sec-WebSocket-Protocol': '' }],
    ['a method other than GET', HANDSHAKE, 'DELETE'],
  ])('refuses %s before the upgrade starts', async (_name, headers, method) => {
    const { port } = await listen();

    const { status, body } = await answerTo(port, headers, method);

    expect(status).toBe('HTTP/1.1 400 Bad Request');
    expect(body).toBe('');
  });

  it.each([
    ['no Connection header', without('Connection')],
    ['a Connection header that names no upgrade', { ...HANDSHAKE, Connection: 'close' }],
    ['a Connection token that only contains it', { ...HANDSHAKE, Connection: 'xupgrade' }],
    ['a parameter on the token', { ...HANDSHAKE, Connection: 'upgrade;q=1' }],
  ])('never answers 200 to a handshake with %s', async (_name, headers) => {
    const { port } = await listen();

    const { status } = await answerTo(port, headers);

    expect(status).toBe('HTTP/1.1 400 Bad Request');
  });

  it.each([
    ['in another case', 'UPGRADE'],
    ['after another token', 'keep-alive, Upgrade'],
    ['before another token', 'Upgrade , keep-alive'],
    ['padded with a tab', 'Upgrade\t'],
  ])('upgrades when Connection names the upgrade %s', async (_name, connection) => {
    const { port } = await listen();

    const { status } = await answerTo(port, { ...HANDSHAKE, Connection: connection });

    expect(status).toBe('HTTP/1.1 101 Switching Protocols');
  });
});

describe('websocket backpressure', () => {
  const FRAME_BYTES = 8 * 1024;
  const FRAMES = 4000;
  const feed = { feedUrl: 'https://a.example/feed.xml', title: 't'.repeat(FRAME_BYTES) };

  /** A client that reads, and can say when it has read a given number of frames. */
  async function reader(port: number) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/_ws/`);
    cleanup.push(() => ws.close());
    let received = 0;
    let wake = () => {};
    ws.onmessage = () => {
      received += 1;
      wake();
    };
    await new Promise((resolve) => (ws.onopen = resolve));
    const hasRead = async (frames: number) => {
      while (received < frames) await new Promise<void>((resolve) => (wake = resolve));
    };
    return { ws, hasRead, received: () => received };
  }

  it('drops a client that stops reading and keeps serving the ones that read', async () => {
    const { broadcast, port } = await listen();
    const stalled = request(port, HANDSHAKE);
    await stalled.head;
    stalled.socket.pause();
    const healthy = await reader(port);
    // The hub registers a client on its own open event, which can trail the client's.
    while (healthy.received() === 0) {
      broadcast(feed as FeedRecord);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const warmUp = healthy.received();

    for (let sent = 1; sent <= FRAMES; sent++) {
      broadcast(feed as FeedRecord);
      await healthy.hasRead(warmUp + sent);
    }

    let stalledBytes = 0;
    stalled.socket.on('data', (chunk) => (stalledBytes += chunk.length));
    const closed = new Promise((resolve) => stalled.socket.once('close', resolve));
    stalled.socket.resume();
    await closed;
    expect(stalledBytes).toBeLessThan(FRAMES * FRAME_BYTES);
    expect(healthy.ws.readyState).toBe(WebSocket.OPEN);
    expect(healthy.received()).toBe(warmUp + FRAMES);
  }, 30_000);
});
