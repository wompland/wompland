import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { AppName } from './running-app.ts';
import { freeAddress, RunningApp } from './running-app.ts';

/** Docker kills a container that has not stopped by itself after this long. */
const DOCKER_PATIENCE_MS = 10_000;
/** How long a womp gives open requests. */
const REQUESTS_DEADLINE_MS = 3_000;
/** Long enough for a womp to hear that it should stop, and well below that. */
const SIGNAL_MS = 500;
/** Where the settings need a womp that these tests do not. */
const NOWHERE = 'http://127.0.0.1:9';

/** A server that says nothing until it is told to, so a sign-in that asks it stays under way. */
class SilentServer {
  readonly #server: Server;
  readonly #asked: Promise<ServerResponse>;

  private constructor(server: Server) {
    this.#server = server;
    this.#asked = once(server, 'request').then(([, response]) => response as ServerResponse);
  }

  static async start(): Promise<SilentServer> {
    const server = createServer().listen(0);
    await once(server, 'listening');
    return new SilentServer(server);
  }

  get address(): string {
    return `http://localhost:${(this.#server.address() as AddressInfo).port}`;
  }

  async isAsked(): Promise<void> {
    await this.#asked;
  }

  async refuse(): Promise<void> {
    (await this.#asked).writeHead(500).end();
  }

  stop(): void {
    this.#server.close();
    this.#server.closeAllConnections();
  }
}

interface SigningIn {
  app: RunningApp;
  authWomp: SilentServer;
  /** The status the person gets, or undefined when the womp stops without an answer. */
  status: Promise<number | undefined>;
}

/** Runs `check` while someone signs in to the womp and AuthWomp has yet to answer. */
async function whileSigningIn(
  name: AppName,
  settings: Record<string, string>,
  check: (signingIn: SigningIn) => Promise<void>,
): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'womps-shutdown-'));
  const authWomp = await SilentServer.start();
  const address = await freeAddress();
  const app = await RunningApp.start(name, address, {
    [`${name.toUpperCase()}_DB`]: join(folder, `${name}.db`),
    SITEWOMP_DATA: join(folder, 'data'),
    SITEWOMP_WORKSPACE: join(folder, 'workspace'),
    OPMLWOMP_URL: NOWHERE,
    RIVERWOMP_URL: NOWHERE,
    SITES_URL: 'http://sites.test',
    BUILDER_URL: NOWHERE,
    OIDC_ISSUER: authWomp.address,
    APP_URL: address,
    ...settings,
  });
  try {
    const status = fetch(`${address}/auth/login`, { redirect: 'manual' }).then(
      (response) => response.status,
      () => undefined,
    );
    await authWomp.isAsked();
    await check({ app, authWomp, status });
  } finally {
    await app.stop();
    authWomp.stop();
    await rm(folder, { recursive: true });
  }
}

describe('when Docker stops it during a sign-in', { concurrency: true }, () => {
  for (const name of ['opmlwomp', 'pinwomp', 'readerwomp', 'riverwomp', 'sitewomp'] as const) {
    it(`${name} answers first`, () =>
      whileSigningIn(name, {}, async ({ app, authWomp, status }) => {
        const stopped = app.shutDown();
        await delay(SIGNAL_MS);
        await authWomp.refuse();
        assert.ok(await status, 'The womp stopped without an answer');
        assert.equal(await stopped, 0);
      }));

    it(`${name} stops in time when neither AuthWomp nor telemetry answers`, async () => {
      const collector = await SilentServer.start();
      const settings = { OTEL_EXPORTER_OTLP_ENDPOINT: collector.address };
      try {
        await whileSigningIn(name, settings, async ({ app }) => {
          const impatience = setTimeout(() => void app.stop(), DOCKER_PATIENCE_MS);
          assert.equal(await app.shutDown(), 0);
          clearTimeout(impatience);
        });
      } finally {
        collector.stop();
      }
    });
  }
});

it('riverwomp does not wait for browsers with a live connection, which never ends by itself', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'womps-shutdown-'));
  const address = await freeAddress();
  const settings = { RIVERWOMP_OPEN: '1', RIVERWOMP_DB: join(folder, 'riverwomp.db') };
  const app = await RunningApp.start('riverwomp', address, settings);
  try {
    const live = new WebSocket(`${address.replace('http', 'ws')}/_ws/`);
    await once(live, 'open');
    const asked = performance.now();
    assert.equal(await app.shutDown(), 0);
    assert.ok(performance.now() - asked < REQUESTS_DEADLINE_MS);
  } finally {
    await app.stop();
    await rm(folder, { recursive: true });
  }
});
