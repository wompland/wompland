import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { cachingFetch } from './http-cache.ts';
import { Runner } from './runner.ts';
import { startScheduler } from './scheduler.ts';
import { Store } from './store.ts';

const SCHEDULER_TICK_MS = 30_000;

const port = Number(process.env.PORT ?? 8787);
const databasePath = resolve(process.env.TUBEWOMP_DB ?? 'data/tubewomp.db');
const adminDir = resolve(import.meta.dirname, '../../dist/admin');

mkdirSync(dirname(databasePath), { recursive: true });
const store = new Store(databasePath);
const runner = new Runner({ store, fetch: cachingFetch(store, fetch) });
const app = createApp({
  store,
  runner,
  adminPassword: process.env.TUBEWOMP_ADMIN_PASSWORD || undefined,
  adminDir: existsSync(adminDir) ? adminDir : undefined,
});
startScheduler(store, runner, SCHEDULER_TICK_MS);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`TubeWomp listening on http://localhost:${info.port} (database ${databasePath})`);
});
