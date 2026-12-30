import { Database } from '@wompland/sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { outboundFetchFor } from '@wompland/outbound';
import { log, startTelemetry } from '@wompland/telemetry';

import { remoteBuilder } from './builder/builder.ts';
import { loadConfig, type Config } from './config.ts';
import { Collections } from './content/collections.ts';
import { ContentFiles } from './content/content-files.ts';
import { MediaLibrary } from './content/media.ts';
import { Schedule } from './content/schedule.ts';
import { Domains } from './db/domains.ts';
import { MIGRATIONS } from './db/schema.ts';
import { Sites } from './db/sites.ts';
import { Webhooks } from './db/webhooks.ts';
import { WebmentionNews } from './db/webmention-news.ts';
import { WebmentionInbox } from './db/webmentions.ts';
import { DeployKeys } from './deploy-keys.ts';
import { Folders } from './folders.ts';
import { SiteGit } from './git.ts';
import { createAdmin } from './http/admin.ts';
import { byHost } from './http/hosts.ts';
import { createSignIn, mailCaller } from './http/sign-in.ts';
import { webmentionEndpoint } from './http/webmention-endpoint.ts';
import { LiveSites } from './live-sites.ts';
import { Publisher } from './publisher.ts';
import { Releases } from './releases.ts';
import { SiteEditor } from './site-editor.ts';
import { SiteRegistry } from './site-registry.ts';
import type { Site } from './site.ts';
import { MDWEB } from './starter.ts';
import { CommentFiles } from './webmentions/comment-files.ts';
import { Moderation } from './webmentions/moderation.ts';
import { OwnerMail } from './webmentions/owner-mail.ts';
import { WebmentionReceiver } from './webmentions/receiver.ts';

/** Below compose's `stop_grace_period`, so the database closes before SIGKILL. */
const TELEMETRY_DEADLINE_MS = 5_000;

/** How late a post can be that has a date, or another look at a webmention. */
const SCHEDULE_EVERY_MS = 60_000;

/** Where `pnpm build` puts the style sheet, the script and the brand files. */
const ASSETS_DIR = resolve(import.meta.dirname, '../dist');

async function main(): Promise<void> {
  const config = loadConfig();
  const stopTelemetry = config.telemetry
    ? startTelemetry(new URL('../package.json', import.meta.url))
    : undefined;
  mkdirSync(config.dataDir, { recursive: true });
  const db = new Database(config.dbPath, { migrations: MIGRATIONS });
  const sites = new Sites(db);
  const domains = new Domains(db);
  const webhooks = new Webhooks(db);
  const inbox = new WebmentionInbox(db);
  const news = new WebmentionNews(db);
  const folders = new Folders(config);
  const keys = new DeployKeys(folders);
  const releases = new Releases(folders);
  const live = new LiveSites(config.sitesUrl, domains);
  const { appUrl } = config.signIn;
  const gitOf = ({ name, remote }: Site) =>
    new SiteGit({
      gitDir: folders.git(name),
      workspace: folders.workspace(name),
      remote,
      ssh: keys.ssh(name),
      email: `sitewomp@${new URL(appUrl).hostname}`,
    });
  const publisher = new Publisher({
    sites,
    folders,
    releases,
    live,
    builder: remoteBuilder(config.builderUrl),
    gitOf,
    starter: MDWEB,
  });
  const editor = new SiteEditor({ publisher, gitOf });
  const files = new ContentFiles({ publisher, editor });
  const collections = new Collections(files);
  const comments = new CommentFiles(files);
  const fetchPage = outboundFetchFor(config);
  const signIn = createSignIn(config);
  const admin = createAdmin({
    sites,
    domains,
    webhooks,
    gitOf,
    registry: new SiteRegistry(sites, folders, keys),
    keys,
    releases,
    live,
    publisher,
    editor,
    files,
    collections,
    media: new MediaLibrary({ publisher, files }),
    fetchPage,
    inbox,
    comments,
    moderation: new Moderation({ live, files, comments, inbox }),
    news,
    config,
    signIn,
    assetsDir: existsSync(ASSETS_DIR) ? ASSETS_DIR : undefined,
  });
  // The sites are there before the first visitor is.
  await publisher.start();
  // GitHub does not call again about a push that nobody heard of.
  for (const name of webhooks.sites()) void publisher.update(name);
  const schedule = new Schedule({ sites, releases, publisher, collections });
  const receiver = new WebmentionReceiver({
    sites,
    live,
    releases,
    files,
    collections,
    comments,
    inbox,
    fetchPage,
  });
  const askAuthWomp = mailCaller(signIn, config.signIn.issuer);
  const ownerMail = new OwnerMail({ sites, live, news, askAuthWomp, appUrl });
  setInterval(() => {
    void receiver.checkDue();
    ownerMail
      .sendDue()
      .catch((error: unknown) => log.error('Emails about webmentions could not be sent', error));
    schedule
      .publishDue()
      .catch((error: unknown) => log.error('Posts with a date could not be published', error));
  }, SCHEDULE_EVERY_MS).unref();
  const server = serve(
    {
      fetch: byHost({
        appUrl,
        admin: admin.fetch,
        live,
        takeWebmention: webmentionEndpoint({ inbox, receiver }),
      }),
      port: config.port,
      hostname: config.host,
    },
    () => log.info(listeningMessage(config)),
  );
  onShutdown(async () => {
    // The database stays open, because a build or a push can still need it. It survives an exit.
    server.close();
    if (stopTelemetry) await Promise.race([stopTelemetry(), delay(TELEMETRY_DEADLINE_MS)]);
  });
}

function listeningMessage({ port, dataDir, sitesUrl, signIn }: Config): string {
  return `SiteWomp listening on http://localhost:${port} (data ${dataDir}), with sites under ${sitesUrl}, signing in with ${signIn.issuer}`;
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

await main();
