import { resolve } from 'node:path';
import type { PersonScope } from '@wompland/domain';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

import manifest from '../package.json' with { type: 'json' };
import { DAY, HOUR, MINUTE } from './time.ts';

/** Another womp where people publish OPML lists. */
export interface ListWomp {
  name: string;
  /** Its base URL with no trailing slash. */
  url: string;
  /** What RiverWomp asks to do there: see the names and addresses of a person's lists. */
  scope: PersonScope;
}

/** A womp that may make rivers for people, by the name RiverWomp calls it. */
export interface RiverMaker {
  name: string;
  /** Who its tokens say it is. */
  clientId: string;
}

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Sign-in with AuthWomp. When undefined, anyone can manage the rivers, which RIVERWOMP_OPEN=1 allows. */
  signIn: OidcSettings | undefined;
  /** The womps whose lists the Add river page offers to the people who publish them. */
  listWomps: ListWomp[];
  /** Where private lists can be shared with RiverWomp: the one origin that gets its own token. */
  opmlWompOrigin: string | undefined;
  /** The womps that a river can say it was made by. Any other goes by its address. */
  riverMakers: RiverMaker[];
  /** Whether to send traces and metrics. The OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
  /** The origin of APP_URL, or null when push callbacks can't be reached. */
  publicUrl: string | null;
  userAgent: string;
  /** The most posts one river view shows, however old they are. */
  riverMaxItems: number;
  itemTtlMs: number;
  /** A feed that leaves every list is deleted after this long. */
  feedRetentionMs: number;
  opmlTtlMs: number;
  feedPollMs: number;
  /** Poll interval for a feed with a live push subscription. */
  pushedFeedPollMs: number;
  maxBackoffMs: number;
  fetchTimeoutMs: number;
  /** A list check stops reading includes this long after it starts. Not set from the environment. */
  listCheckMs: number;
  fetchConcurrency: number;
  maxFeedBytes: number;
  /** Lets feeds on loopback and LAN addresses through. For local development only. */
  allowPrivateNetworks: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const opmlWompUrl = baseUrl(env, 'OPMLWOMP_URL');
  return {
    port: int(env, 'PORT', 8789),
    host: env.HOST ?? '0.0.0.0',
    dbPath: resolve(env.RIVERWOMP_DB || 'data/riverwomp.db'),
    signIn: loadSignIn(env),
    listWomps: [
      ...listWomp('OpmlWomp', 'opmlwomp.titles.read', opmlWompUrl),
      ...listWomp('TubeWomp', 'tubewomp.titles.read', baseUrl(env, 'TUBEWOMP_URL')),
    ],
    opmlWompOrigin: opmlWompUrl && new URL(opmlWompUrl).origin,
    riverMakers: riverMakers(env),
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    publicUrl: reachableOrigin(baseUrl(env, 'APP_URL')),
    userAgent: `RiverWomp/${manifest.version} (+https://river.wompland.com)`,
    riverMaxItems: positive(env, 'RIVER_MAX_ITEMS', 300),
    itemTtlMs: positive(env, 'ITEM_TTL_DAYS', 30) * DAY,
    feedRetentionMs: int(env, 'FEED_RETENTION_DAYS', 30) * DAY,
    opmlTtlMs: positive(env, 'OPML_TTL_MINUTES', 5) * MINUTE,
    feedPollMs: positive(env, 'FEED_POLL_MINUTES', 30) * MINUTE,
    pushedFeedPollMs: positive(env, 'PUSHED_FEED_POLL_MINUTES', 360) * MINUTE,
    maxBackoffMs: positive(env, 'MAX_BACKOFF_HOURS', 24) * HOUR,
    fetchTimeoutMs: positive(env, 'FETCH_TIMEOUT_SECONDS', 20) * 1000,
    listCheckMs: MINUTE,
    fetchConcurrency: positive(env, 'FETCH_CONCURRENCY', 8),
    maxFeedBytes: positive(env, 'MAX_FEED_MB', 4) * 1024 * 1024,
    allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORKS === 'true',
  };
}

function int(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${key} must be a non-negative integer, got "${raw}"`);
  return n;
}

/** For counts and intervals where zero would stall or flood the poller. */
function positive(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const n = int(env, key, fallback);
  if (n < 1) throw new Error(`${key} must be at least 1, got "${env[key]}"`);
  return n;
}

/** APP_URL has a use without sign-in too, so on its own it does not ask for sign-in. */
function loadSignIn(env: NodeJS.ProcessEnv): OidcSettings | undefined {
  if (Object.entries(env).some(([key, value]) => key.startsWith('OIDC_') && value)) {
    return loadOidcConfig(env);
  }
  if (env.RIVERWOMP_OPEN === '1') return undefined;
  throw new Error(
    'Set the OIDC_* sign-in variables, or RIVERWOMP_OPEN=1 to let anyone manage the rivers, for local use.',
  );
}

/** An http(s) URL with no trailing slash, or undefined when the variable is unset. */
function baseUrl(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key];
  if (!raw) return undefined;
  if (!/^https?:$/.test(URL.parse(raw)?.protocol ?? '')) {
    throw new Error(`${key} must be an http(s) URL, got "${raw}"`);
  }
  return raw.replace(/\/+$/, '');
}

/** None when the womp's URL is not set. */
function listWomp(name: string, scope: PersonScope, url: string | undefined): ListWomp[] {
  return url === undefined ? [] : [{ name, url, scope }];
}

/** ReaderWomp's client id is the address of its document, unless AuthWomp gave it another. */
function riverMakers(env: NodeJS.ProcessEnv): RiverMaker[] {
  const url = baseUrl(env, 'READERWOMP_URL');
  const clientId = env.READERWOMP_CLIENT_ID || (url && `${url}/auth/client.json`);
  return clientId ? [{ name: 'ReaderWomp', clientId }] : [];
}

/** Push needs a callback the internet can reach, so localhost counts as unset. */
function reachableOrigin(appUrl: string | undefined): string | null {
  if (appUrl === undefined) return null;
  const url = new URL(appUrl);
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) return null;
  return url.origin;
}
