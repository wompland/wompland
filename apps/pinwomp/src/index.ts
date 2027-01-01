import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { outboundFetchFor } from '@wompland/outbound';
import { onShutdown } from '@wompland/shutdown';
import { log, startTelemetry } from '@wompland/telemetry';

import { loadConfig, type Config } from './config.ts';
import { Store } from './db/store.ts';
import { createApp } from './http/app.ts';
import { createSignIn } from './http/sign-in.ts';
import { pageDetailsReader } from './page-details.ts';

/** Where `pnpm build` puts the style sheet, the scripts and the brand files. */
const ASSETS_DIR = resolve(import.meta.dirname, '../dist');

function main(): void {
  const config = loadConfig();
  const stopTelemetry = config.telemetry
    ? startTelemetry(new URL('../package.json', import.meta.url))
    : undefined;
  mkdirSync(dirname(config.dbPath), { recursive: true });
  const store = new Store(config.dbPath);
  const app = createApp({
    store,
    config,
    readPageDetails: pageDetailsReader(outboundFetchFor(config), config.userAgent),
    signIn: createSignIn(config),
    assetsDir: existsSync(ASSETS_DIR) ? ASSETS_DIR : undefined,
  });
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () =>
    log.info(listeningMessage(config)),
  );
  onShutdown({ server, stopTelemetry, store });
}

function listeningMessage({ port, dbPath, signIn }: Config): string {
  const access = signIn ? `signing in with ${signIn.issuer}` : 'open to anyone';
  return `PinWomp listening on http://localhost:${port} (database ${dbPath}), ${access}`;
}

main();
