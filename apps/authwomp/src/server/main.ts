import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { SigningKey } from './keys.ts';
import { Store } from './store.ts';

const config = loadConfig();
const assetsDir = resolve(import.meta.dirname, '../../dist');

mkdirSync(dirname(config.databasePath), { recursive: true });
const store = new Store(config.databasePath);
const app = createApp({
  issuer: config.issuer,
  store,
  signingKey: await SigningKey.loadOrCreate(store),
  now: Date.now,
  assetsDir: existsSync(assetsDir) ? assetsDir : undefined,
});
serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `AuthWomp listening on http://localhost:${info.port} as ${config.issuer} (database ${config.databasePath})`,
  );
});
