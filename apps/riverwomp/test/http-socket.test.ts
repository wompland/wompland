import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppDeps } from '../src/http/app.ts';
import { MAX_BROADCAST_BYTES } from '../src/http/socket.ts';
import { A, EMPTY, setup } from './support/http-app.ts';

describe('websocket', () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

  async function listen(overrides: Partial<AppDeps> = {}) {
    const { app, websocket, deps, broadcast } = setup(overrides);
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1', websocket });
    await new Promise((resolve) => server.once('listening', resolve));
    cleanup.push(() => server.close());
    const { port } = server.address() as AddressInfo;
    return { deps, broadcast, url: `ws://127.0.0.1:${port}` };
  }

  function connect(url: string): Promise<WebSocket> {
    const ws = new WebSocket(url);
    cleanup.push(() => ws.close());
    return new Promise((resolve, reject) => {
      ws.onopen = () => resolve(ws);
      ws.onerror = () => reject(new Error(`could not connect to ${url}`));
    });
  }

  it('broadcasts updatedFeed to every open client and survives a closed one', async () => {
    const { deps, broadcast, url } = await listen();
    const [stays, leaves] = [await connect(`${url}/_ws/`), await connect(`${url}/_ws/`)];
    stays.send('hello world');
    leaves.close();
    const feed = deps.store.feeds.get(A)!;
    const frame = new Promise<string>((resolve) => {
      stays.onmessage = (event) => resolve(String(event.data));
    });
    // The server registers a client on its own open event, which can trail the client's.
    const timer = setInterval(() => broadcast(feed), 20);
    cleanup.push(() => clearInterval(timer));
    expect(await frame).toMatch(/^updatedFeed\r\{"feedUrl":"https:\/\/a\.example\/feed\.xml",/);
  });

  it('leaves null fields out of the frame, as the HTTP API does', async () => {
    const { deps, broadcast, url } = await listen();
    const client = await connect(`${url}/_ws/`);
    const feed = deps.store.feeds.get(EMPTY)!;
    expect(feed.whenUpdated).toBeNull();
    const frame = new Promise<string>((resolve) => {
      client.onmessage = (event) => resolve(String(event.data));
    });
    const timer = setInterval(() => broadcast(feed), 20);
    cleanup.push(() => clearInterval(timer));
    const [command, json] = (await frame).split('\r');
    expect(command).toBe('updatedFeed');
    expect(JSON.parse(json ?? '')).toMatchObject({ feedUrl: EMPTY });
    expect(json).not.toContain('null');
  });

  it('keeps a frame small when a feed carries a huge description', async () => {
    const { deps, broadcast, url } = await listen();
    const client = await connect(`${url}/_ws/`);
    const feed = {
      ...deps.store.feeds.get(A)!,
      description: 'x'.repeat(5 * 1024 * 1024),
    };
    const frame = new Promise<string>((resolve) => {
      client.onmessage = (event) => resolve(String(event.data));
    });
    const timer = setInterval(() => broadcast(feed), 20);
    cleanup.push(() => clearInterval(timer));
    const text = await frame;
    expect(text.length).toBeLessThanOrEqual(MAX_BROADCAST_BYTES);
    const [, json] = text.split('\r');
    expect(JSON.parse(json ?? '')).toMatchObject({
      feedUrl: A,
      whenUpdated: feed.whenUpdated,
    });
  });

  it('still tells clients a feed updated when its title alone is huge', async () => {
    const { deps, broadcast, url } = await listen();
    const client = await connect(`${url}/_ws/`);
    const feed = { ...deps.store.feeds.get(A)!, title: 't'.repeat(20_000) };
    const frame = new Promise<string>((resolve) => {
      client.onmessage = (event) => resolve(String(event.data));
    });
    const timer = setInterval(() => broadcast(feed), 20);
    cleanup.push(() => clearInterval(timer));
    const text = await frame;
    expect(text.length).toBeLessThanOrEqual(MAX_BROADCAST_BYTES);
    const [, json] = text.split('\r');
    const sent = JSON.parse(json ?? '');
    expect(sent).toMatchObject({ feedUrl: A, whenUpdated: feed.whenUpdated });
    expect(sent).not.toHaveProperty('description');
  });

  it('closes a socket that sends an oversized frame', async () => {
    const { url } = await listen();
    const client = await connect(`${url}/_ws/`);
    const closed = new Promise<number>((resolve) => {
      client.onclose = (event) => resolve(event.code);
    });
    client.send('x'.repeat(2048));
    expect(await closed).toBe(1009);
  });

  it('refuses a connection beyond the cap and admits one again after a close', async () => {
    const { url } = await listen({ maxSockets: 1 });
    const first = await connect(`${url}/_ws/`);
    await expect(connect(`${url}/_ws/`)).rejects.toThrow('could not connect');
    const closed = new Promise((resolve) => (first.onclose = resolve));
    first.close();
    await closed;
    await vi.waitFor(() => connect(`${url}/_ws/`), { timeout: 20_000 });
  });

  it('refuses an upgrade at the root', async () => {
    const { url } = await listen();
    await expect(connect(`${url}/`)).rejects.toThrow('could not connect');
  });
});
