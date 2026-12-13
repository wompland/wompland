import { join } from 'node:path';

import { DAY, HOUR, MINUTE } from './time.ts';

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  whitelistPath: string;
  /** Public origin with no trailing slash, or null when push callbacks can't be reached. */
  publicUrl: string | null;
  userAgent: string;
  riverMaxItems: number;
  riverMaxAgeMs: number;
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
  const dataDir = env.DATA_DIR ?? './data';
  return {
    port: int(env, 'PORT', 3000),
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    dbPath: join(dataDir, 'river.db'),
    whitelistPath: join(dataDir, 'whitelist.json'),
    publicUrl: parsePublicUrl(env.PUBLIC_URL),
    userAgent: 'River/0.1 (+https://github.com/geekitycom/river)',
    riverMaxItems: positive(env, 'RIVER_MAX_ITEMS', 300),
    riverMaxAgeMs: positive(env, 'RIVER_MAX_AGE_HOURS', 72) * HOUR,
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

/** Push needs a callback the internet can reach, so localhost counts as unset. */
function parsePublicUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const url = new URL(raw);
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) return null;
  return url.origin;
}
