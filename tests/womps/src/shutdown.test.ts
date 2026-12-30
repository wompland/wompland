import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { freeAddress, RunningApp } from './running-app.ts';

/** Docker kills a container that has not stopped by itself after this long. */
const DOCKER_PATIENCE_MS = 10_000;
const BODY = '{}';

let folder: string;
let app: RunningApp;
let address: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'womps-shutdown-'));
  address = await freeAddress();
});

afterEach(async () => {
  await app.stop();
  await rm(folder, { recursive: true });
});

const womps = [
  {
    name: 'authwomp',
    path: '/token',
    contentType: 'application/x-www-form-urlencoded',
    settings: () => ({ AUTHWOMP_ISSUER: address, AUTHWOMP_DB: join(folder, 'authwomp.db') }),
  },
  {
    name: 'tubewomp',
    path: '/api/analyze',
    contentType: 'application/json',
    settings: () => ({ TUBEWOMP_OPEN: '1', TUBEWOMP_DB: join(folder, 'tubewomp.db') }),
  },
] as const;

for (const { name, path, contentType, settings } of womps) {
  describe(`${name}, when Docker stops it`, () => {
    it('answers a request that is under way', async () => {
      app = await RunningApp.start(name, address, settings());
      const request = await startRequest(path, contentType);
      const stopped = app.shutDown();
      request.write(BODY);
      assert.match(await text(request), /^HTTP\/1\.1 400 /);
      assert.equal(await stopped, 0);
    });

    it('stops in time when a request never ends and telemetry does not answer', async () => {
      const silent = createServer().listen(0);
      await once(silent, 'listening');
      const { port } = silent.address() as { port: number };
      try {
        const telemetry = { OTEL_EXPORTER_OTLP_ENDPOINT: `http://localhost:${port}` };
        app = await RunningApp.start(name, address, { ...settings(), ...telemetry });
        const request = await startRequest(path, contentType);
        const impatience = setTimeout(() => void app.stop(), DOCKER_PATIENCE_MS);
        assert.equal(await app.shutDown(), 0);
        clearTimeout(impatience);
        request.destroy();
      } finally {
        silent.close();
      }
    });
  });
}

/**
 * Posts everything but the body. The app says when it is ready for that, so the request is under way.
 * `contentType` is one the route reads, or else it would answer without waiting for the body.
 */
async function startRequest(path: string, contentType: string): Promise<Socket> {
  const { hostname, port } = new URL(address);
  const socket = connect(Number(port), hostname);
  socket.on('error', () => undefined);
  socket.write(
    [
      `POST ${path} HTTP/1.1`,
      `Host: ${hostname}:${port}`,
      `Content-Type: ${contentType}`,
      `Content-Length: ${BODY.length}`,
      'Expect: 100-continue',
      'Connection: close',
      '\r\n',
    ].join('\r\n'),
  );
  const [interim] = (await once(socket, 'data')) as [Buffer];
  assert.match(interim.toString(), /^HTTP\/1\.1 100 /);
  return socket;
}
