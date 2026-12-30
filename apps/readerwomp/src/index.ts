import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { clientAddressResolver } from '@wompland/client-address';
import { log, startTelemetry } from '@wompland/telemetry';

import { AppAccess } from './app-access.ts';
import { loadConfig, type Config } from './config.ts';
import { Store } from './db/store.ts';
import { FeedIcons } from './feed-icons.ts';
import { Following } from './following.ts';
import { createApp } from './http/app.ts';
import { createSignIn } from './http/sign-in.ts';
import { syncForAWhile } from './http/sync-for-a-while.ts';
import { ListEditing } from './list-editing.ts';
import { OpmlLists } from './opml-lists.ts';
import { Rivers } from './rivers.ts';
import { Syncs } from './syncs.ts';
import type { Clock } from './time.ts';

/** Below compose's `stop_grace_period`, so the store closes before SIGKILL. */
const TELEMETRY_DEADLINE_MS = 5_000;

/** AuthWomp answers a refused connection in a moment. A sync of someone who may is longer. */
const ASK_AGAIN_WAIT_MS = 8_000;

/** Where `pnpm build` puts the style sheet, the script and the brand files. */
const ASSETS_DIR = resolve(import.meta.dirname, '../dist');

function main(): void {
  const config = loadConfig();
  const stopTelemetry = config.telemetry
    ? startTelemetry(new URL('../package.json', import.meta.url))
    : undefined;
  mkdirSync(dirname(config.dbPath), { recursive: true });
  const store = new Store(config.dbPath);
  const signIn = createSignIn(config, store);
  const opmlLists = new OpmlLists(signIn.destination(config.opmlWompUrl));
  const rivers = new Rivers(signIn.destination(config.riverWompUrl));
  const clock: Clock = () => new Date();
  const syncs = new Syncs({ store, opmlLists, rivers, clock });
  const following = new Following({
    store,
    opmlLists,
    rivers,
    riverWompUrl: config.riverWompUrl,
    clock,
  });
  const app = createApp({
    store,
    config,
    signIn,
    opmlLists,
    following,
    syncs,
    icons: new FeedIcons(rivers, clock),
    access: new AppAccess({
      store,
      askAgain: (person) => syncForAWhile(syncs, person, ASK_AGAIN_WAIT_MS),
      clock,
    }),
    editing: new ListEditing({ store, opmlLists, syncs }),
    addressOf: clientAddressResolver(config.trustProxy),
    clock,
    assetsDir: existsSync(ASSETS_DIR) ? ASSETS_DIR : undefined,
  });
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () =>
    log.info(listeningMessage(config)),
  );
  syncs.start();
  onShutdown(async () => {
    server.close();
    syncs.stop();
    store.close();
    if (stopTelemetry) await Promise.race([stopTelemetry(), delay(TELEMETRY_DEADLINE_MS)]);
  });
}

function listeningMessage({ port, dbPath, signIn }: Config): string {
  return `ReaderWomp listening on http://localhost:${port} (database ${dbPath}), signing in with ${signIn.issuer}`;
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
