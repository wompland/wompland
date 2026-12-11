import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { SigningKey } from './keys.ts';
import { gitHubProvider } from './providers/github.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { wordPressProvider } from './providers/wordpress.ts';
import { Store } from './store.ts';

const config = loadConfig();
const assetsDir = resolve(import.meta.dirname, '../../dist');

const providers: OAuthProvider[] = [];
if (config.github !== undefined) providers.push(gitHubProvider(config.github, fetch));
if (config.wordpress !== undefined) providers.push(wordPressProvider(config.wordpress, fetch));

mkdirSync(dirname(config.databasePath), { recursive: true });
const store = new Store(config.databasePath);
const app = createApp({
  issuer: config.issuer,
  store,
  signingKey: await SigningKey.loadOrCreate(store),
  now: Date.now,
  providers,
  assetsDir: existsSync(assetsDir) ? assetsDir : undefined,
});
serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `AuthWomp listening on http://localhost:${info.port} as ${config.issuer} (database ${config.databasePath})`,
  );
});
