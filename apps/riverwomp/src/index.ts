import { mkdirSync } from 'node:fs';
import { serve } from '@hono/node-server';

import { loadConfig, type Config } from './config.ts';
import { openStore, type Store } from './db/store.ts';
import { createApp } from './http/app.ts';
import { Clock } from './poll/clock.ts';
import { Poller } from './poll/poller.ts';
import { createPush } from './push/index.ts';
import { WhitelistWatcher } from './whitelist.ts';

/** Below compose's `stop_grace_period`, so the WAL checkpoint in `store.close()` beats SIGKILL. */
const SHUTDOWN_DEADLINE_MS = 10_000;

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

function main(): void {
  const config = loadConfig();
  const store = openStoreIn(config);
  const whitelist = new WhitelistWatcher({
    path: config.whitelistPath,
    settings: store.settings,
    onChange: (next) => poller.syncWhitelist(next),
    log,
  });
  const push = createPush({ store, config, log, onNotify: (url) => poller.notify(url) });
  const http = createApp({ store, config, push, whitelist: () => whitelist.current() });
  const poller = new Poller(
    { store, config, push, clock: new Clock(), log, onFeedUpdated: http.broadcast },
    () => whitelist.current(),
  );
  const server = listen(http, config);
  whitelist.start();
  poller.start();
  onShutdown(async () => {
    whitelist.close();
    server.close();
    await Promise.race([poller.stop(), delay(SHUTDOWN_DEADLINE_MS)]);
    store.close();
  });
}

function openStoreIn(config: Config): Store {
  mkdirSync(config.dataDir, { recursive: true });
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
    () => log(listeningMessage(config)),
  );
  return server;
}

function listeningMessage(config: Config): string {
  const push = config.publicUrl ? `as ${config.publicUrl}` : 'with push disabled (no PUBLIC_URL)';
  return `river listening on ${config.host}:${config.port} ${push}`;
}

function onShutdown(cleanup: () => Promise<void>): void {
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`${signal}: shutting down`);
    await cleanup();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

main();
