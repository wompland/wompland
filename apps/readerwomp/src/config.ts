import { resolve } from 'node:path';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Whether a reverse proxy adds the client's address to `X-Forwarded-For`. */
  trustProxy: boolean;
  /** Sign-in with AuthWomp. */
  signIn: OidcSettings;
  /** OpmlWomp's origin, which keeps the lists. */
  opmlWompUrl: string;
  /** RiverWomp's origin, which reads the feeds. */
  riverWompUrl: string;
  /** Whether to send traces and metrics. The OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
}

/** Throws when a setting is missing, because ReaderWomp is nothing without the three other womps. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const signIn = loadOidcConfig(env);
  if (signIn === undefined) {
    throw new Error('Set OIDC_ISSUER to the address of AuthWomp, and APP_URL to this one’s own.');
  }
  return {
    port: port(env.PORT || '8793'),
    host: env.HOST ?? '0.0.0.0',
    dbPath: databasePath(env),
    trustProxy: env.READERWOMP_TRUST_PROXY === '1',
    signIn,
    opmlWompUrl: wompOrigin(env, 'OPMLWOMP_URL'),
    riverWompUrl: wompOrigin(env, 'RIVERWOMP_URL'),
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
  };
}

export const databasePath = (env: NodeJS.ProcessEnv): string =>
  resolve(env.READERWOMP_DB || 'data/readerwomp.db');

function port(text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 65_535) {
    throw new Error(`PORT must be a port number, got "${text}"`);
  }
  return value;
}

function wompOrigin(env: NodeJS.ProcessEnv, key: 'OPMLWOMP_URL' | 'RIVERWOMP_URL'): string {
  const text = env[key];
  if (!text) throw new Error(`Set ${key}. ReaderWomp needs both OpmlWomp and RiverWomp.`);
  const url = URL.parse(text);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new Error(`${key} must be an http(s) URL, got "${text}"`);
  }
  return url.origin;
}
