import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { outboundFetchFor } from '@wompland/outbound';
import { rssCloudFor } from '@wompland/rsscloud';
import { log, startTelemetry } from '@wompland/telemetry';

import { loadConfig, type Config } from './config.ts';
import { Store } from './db/store.ts';
import { discover } from './discover/discover.ts';
import { documentLoader } from './discover/document.ts';
import { createApp, type FindProblems } from './http/app.ts';
import { createSignIn } from './http/sign-in.ts';
import type { Discover } from './list-editor.ts';
import { fetchProblems } from './problems.ts';
import { wompNotifier } from './sharing.ts';

/** Below compose's `stop_grace_period`, so the store closes before SIGKILL. */
const TELEMETRY_DEADLINE_MS = 5_000;

/** The longest a person waits to hear what is behind an address, however many pages that takes. */
const DISCOVERY_DEADLINE_MS = 20_000;

/** Where `pnpm build` puts the style sheet, the scripts and the brand files. */
const ASSETS_DIR = resolve(import.meta.dirname, '../dist');

function main(): void {
  const config = loadConfig();
  const stopTelemetry = config.telemetry
    ? startTelemetry(new URL('../package.json', import.meta.url))
    : undefined;
  mkdirSync(dirname(config.dbPath), { recursive: true });
  const store = new Store(config.dbPath);
  const signIn = createSignIn(config);
  const app = createApp({
    store,
    config,
    discover: discoverer(config),
    findProblems: problemFinder(config),
    signIn,
    rssCloud: rssCloudFor(config.publicOrigin, config.userAgent),
    notifyWomp: signIn && wompNotifier(signIn, config.sharingWomps),
    assetsDir: existsSync(ASSETS_DIR) ? ASSETS_DIR : undefined,
  });
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () =>
    log.info(listeningMessage(config)),
  );
  onShutdown(async () => {
    server.close();
    store.close();
    if (stopTelemetry) await Promise.race([stopTelemetry(), delay(TELEMETRY_DEADLINE_MS)]);
  });
}

function discoverer(config: Config): Discover {
  const outbound = outboundFetchFor(config);
  const { userAgent } = config;
  return (address) => {
    const signal = AbortSignal.timeout(DISCOVERY_DEADLINE_MS);
    return discover(address, documentLoader({ outbound, userAgent, signal }));
  };
}

function problemFinder({ riverWompOrigin, userAgent }: Config): FindProblems | undefined {
  if (riverWompOrigin === undefined) return undefined;
  return (urls) => fetchProblems(riverWompOrigin, urls, userAgent);
}

function listeningMessage({ port, dbPath, signIn }: Config): string {
  const access = signIn ? `signing in with ${signIn.issuer}` : 'open to anyone';
  return `OpmlWomp listening on http://localhost:${port} (database ${dbPath}), ${access}`;
}

function onShutdown(cleanup: () => Promise<void>): void {
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`${signal}: shutting down`);
    await cleanup();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

main();
