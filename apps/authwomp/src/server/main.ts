import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { metrics } from '@opentelemetry/api';
import { clientAddressResolver } from '@wompland/client-address';
import { outboundFetchFor } from '@wompland/outbound';
import { log, startTelemetry } from '@wompland/telemetry';
import { AgentDocuments } from './agent-documents.ts';
import { createApp } from './app.ts';
import { ClientDocuments } from './client-documents.ts';
import type { Config, MailConfig } from './config.ts';
import { loadConfig } from './config.ts';
import { everyDay } from './every-day.ts';
import { SigningKeys } from './keys.ts';
import { brevoMailer } from './mail/brevo.ts';
import { consoleMailer } from './mail/console.ts';
import type { Mailer } from './mail/mailer.ts';
import { smtpMailer } from './mail/smtp.ts';
import { AuthMetrics } from './metrics.ts';
import { gitHubProvider } from './providers/github.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { wordPressProvider } from './providers/wordpress.ts';
import { Store } from './store/store.ts';

/** Together below the 10 seconds after which Docker kills the container, so the store closes first. */
const REQUESTS_DEADLINE_MS = 3_000;
const TELEMETRY_DEADLINE_MS = 5_000;

const config = loadConfig();
const stopTelemetry = config.telemetry
  ? startTelemetry(new URL('../../package.json', import.meta.url))
  : undefined;
const assetsDir = resolve(import.meta.dirname, '../../dist');

mkdirSync(dirname(config.databasePath), { recursive: true });
const store = new Store(config.databasePath);
const signingKeys = await SigningKeys.open(store.signingKeys, Date.now);
const outbound = outboundFetchFor(config);
const clientDocuments = new ClientDocuments(store, outbound, Date.now);
const agentDocuments = new AgentDocuments(store, outbound, Date.now);
const app = createApp({
  issuer: config.issuer,
  store,
  signingKeys,
  clientDocuments,
  agentDocuments,
  now: Date.now,
  clientIp: clientAddressResolver(config.trustProxy),
  providers: providersOf(config),
  mailer: config.mail === undefined ? undefined : mailerOf(config.mail),
  metrics: new AuthMetrics(metrics.getMeter('authwomp')),
  assetsDir: existsSync(assetsDir) ? assetsDir : undefined,
});
everyDay(() => signingKeys.rotateWhenDue(), 'Could not rotate the signing key');
everyDay(() => clientDocuments.readAll(), 'Could not read the documents of the apps');
everyDay(() => agentDocuments.refreshAll(), 'Could not read the documents of the agents');
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  log.info(
    `AuthWomp listening on http://localhost:${info.port} as ${config.issuer} (database ${config.databasePath})${stopTelemetry === undefined ? '' : ', sending telemetry'}`,
  );
});

// Docker stops the container with SIGTERM.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutDown());
}

/** Finishes open requests and sends pending telemetry first, but waits for neither forever. */
async function shutDown(): Promise<void> {
  const requestsDone = new Promise((resolve) => server.close(resolve));
  await Promise.race([requestsDone, delay(REQUESTS_DEADLINE_MS)]);
  // What telemetry could not send is lost, but must not keep the store open.
  const telemetrySent = Promise.resolve(stopTelemetry?.()).catch(() => undefined);
  await Promise.race([telemetrySent, delay(TELEMETRY_DEADLINE_MS)]);
  store.close();
  process.exit(0);
}

function providersOf(config: Config): OAuthProvider[] {
  const providers: OAuthProvider[] = [];
  if (config.github !== undefined) providers.push(gitHubProvider(config.github, fetch));
  if (config.wordpress !== undefined) providers.push(wordPressProvider(config.wordpress, fetch));
  return providers;
}

function mailerOf(mail: MailConfig): Mailer {
  switch (mail.kind) {
    case 'console':
      return consoleMailer();
    case 'smtp':
      return smtpMailer(mail.url, mail.from);
    case 'brevo':
      return brevoMailer(mail.apiKey, mail.from, fetch);
  }
}
