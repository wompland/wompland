import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { rssCloudFor } from '@wompland/rsscloud';
import { onShutdown } from '@wompland/shutdown';
import { log, startTelemetry } from '@wompland/telemetry';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { checkPublishedFeeds } from './feed-check.ts';
import { cachingFetch } from './http-cache.ts';
import { politeFetch } from './polite-fetch.ts';
import { publicFetch } from './public-fetch.ts';
import { Runner } from './runner.ts';
import { startScheduler } from './scheduler.ts';
import { createSignIn } from './sign-in.ts';
import { Store } from './store.ts';

const SCHEDULER_TICK_MS = 30_000;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60_000;

const config = loadConfig();
const stopTelemetry = config.telemetry
  ? startTelemetry(new URL('../../package.json', import.meta.url))
  : undefined;
const adminDir = resolve(import.meta.dirname, '../../dist/admin');

mkdirSync(dirname(config.databasePath), { recursive: true });
const store = new Store(config.databasePath);
store.failInterruptedRuns();
void cleanUp();
setInterval(() => void cleanUp(), CLEANUP_INTERVAL_MS).unref();
const rssCloud = rssCloudFor(config.signIn?.appUrl, config.userAgent);
const runner = new Runner({
  store,
  fetch: politeFetch({ userAgent: config.userAgent, fetch: cachingFetch(store, publicFetch()) }),
  rssCloud,
});
const app = createApp({
  store,
  runner,
  signIn: createSignIn(config),
  rssCloud,
  adminDir: existsSync(adminDir) ? adminDir : undefined,
  userAgent: config.userAgent,
});
const stopScheduler = startScheduler(store, runner, SCHEDULER_TICK_MS);
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  const signIn =
    config.signIn === undefined ? 'open to anyone' : `signing in with ${config.signIn.issuer}`;
  log.info(
    `TubeWomp listening on http://localhost:${info.port} (database ${config.databasePath}), ${signIn}${stopTelemetry === undefined ? '' : ', sending telemetry'}`,
  );
});

async function cleanUp(): Promise<void> {
  store.deleteStale(new Date());
  if (config.riverWompOrigin === undefined) return;
  const riverWomp = { origin: config.riverWompOrigin, userAgent: config.userAgent };
  await checkPublishedFeeds(store, riverWomp).catch((error: unknown) =>
    log.error('Could not ask RiverWomp which feeds are broken', error),
  );
}

onShutdown({ server, stopWork: stopScheduler, stopTelemetry, store });
