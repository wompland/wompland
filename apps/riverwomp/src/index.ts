import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { log, startTelemetry, untraced } from '@wompland/telemetry';

import { loadConfig, type Config } from './config.ts';
import { openStore, type Store } from './db/store.ts';
import { createApp } from './http/app.ts';
import { createSignIn } from './http/sign-in.ts';
import { IconKeeper } from './icons/icon-keeper.ts';
import { Clock } from './poll/clock.ts';
import { Poller } from './poll/poller.ts';
import { createPush } from './push/index.ts';

/** Together below compose's `stop_grace_period`, so the WAL checkpoint in `store.close()` beats SIGKILL. */
const FETCHES_DEADLINE_MS = 10_000;
const TELEMETRY_DEADLINE_MS = 5_000;

/** Where `pnpm build` puts the style sheet, the app menu script and the brand files. */
const ASSETS_DIR = resolve(import.meta.dirname, '../dist');

const logInfo = (message: string) => log.info(message);

function main(): void {
  const config = loadConfig();
  const stopTelemetry = config.telemetry
    ? startTelemetry(new URL('../package.json', import.meta.url))
    : undefined;
  const store = openStoreIn(config);
  const push = createPush({
    store,
    config,
    log: logInfo,
    onNotify: (url) => untraced(() => poller.notify(url)),
  });
  const signIn = createSignIn(config);
  const http = createApp({
    store,
    config,
    push,
    syncLists: () => untraced(() => poller.syncLists()),
    readList: (address) => untraced(() => poller.readList(address)),
    readNewFeed: (river, feedUrl) => untraced(() => poller.readNewFeed(river, feedUrl)),
    listChanged: (address) => untraced(() => poller.listChanged(address)),
    signIn,
    assetsDir: existsSync(ASSETS_DIR) ? ASSETS_DIR : undefined,
  });
  const clock = new Clock();
  const poller = new Poller({
    store,
    config,
    push,
    askOpmlWomp:
      config.opmlWompOrigin === undefined
        ? undefined
        : signIn?.destination(config.opmlWompOrigin).asApp('opmlwomp.shared-lists.read'),
    clock,
    log: logInfo,
    onFeedUpdated: http.broadcast,
  });
  const icons = new IconKeeper({ store, config, clock, log: logInfo });
  const server = listen(http, config);
  poller.syncLists();
  poller.start();
  icons.start();
  onShutdown(async () => {
    server.close();
    await Promise.race([Promise.all([poller.stop(), icons.stop()]), delay(FETCHES_DEADLINE_MS)]);
    store.close();
    if (stopTelemetry) await Promise.race([stopTelemetry(), delay(TELEMETRY_DEADLINE_MS)]);
  });
}

function openStoreIn(config: Config): Store {
  mkdirSync(dirname(config.dbPath), { recursive: true });
  return openStore(config.dbPath);
}

function listen(http: ReturnType<typeof createApp>, config: Config) {
  const server = serve(
    {
      fetch: http.app.fetch,
      port: config.port,
      hostname: config.host,
      websocket: http.websocket,
    },
    () => log.info(listeningMessage(config)),
  );
  return server;
}

function listeningMessage(config: Config): string {
  const signIn = config.signIn ? `signing in with ${config.signIn.issuer}` : 'open to anyone';
  const push = config.publicUrl ? `push as ${config.publicUrl}` : 'push off (no public APP_URL)';
  return `RiverWomp listening on http://localhost:${config.port} (database ${config.dbPath}), ${signIn} and ${push}`;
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
