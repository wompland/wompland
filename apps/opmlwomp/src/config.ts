import { resolve } from 'node:path';
import type { PersonScope, Url } from '@wompland/domain';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

import manifest from '../package.json' with { type: 'json' };
import type { ListUsingWomp } from './list-uses.ts';
import type { SharingWomp } from './sharing.ts';

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Sign-in with AuthWomp. When undefined, anyone can manage the lists, which OPMLWOMP_OPEN=1 allows. */
  signIn: OidcSettings | undefined;
  /** The origin that browsers reach this server at, from APP_URL. When undefined, each request's own. */
  publicOrigin: string | undefined;
  /** RiverWomp's origin, from RIVERWOMP_URL. When set, a list's page says which of its feeds are broken. */
  riverWompOrigin: string | undefined;
  /** The womps that people can share a private list with. */
  sharingWomps: SharingWomp[];
  /** The womps that a list's page asks whether they use the list, to link to it there. */
  listUsingWomps: ListUsingWomp[];
  /** Whether to send traces and metrics. The OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
  userAgent: string;
  /** Lets addresses on loopback and the LAN through. For local development only. */
  allowPrivateNetworks: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: port(env.PORT || '8791'),
    host: env.HOST ?? '0.0.0.0',
    dbPath: resolve(env.OPMLWOMP_DB || 'data/opmlwomp.db'),
    signIn: loadSignIn(env),
    publicOrigin: origin(env, 'APP_URL'),
    riverWompOrigin: origin(env, 'RIVERWOMP_URL'),
    sharingWomps: sharingWomps(env),
    listUsingWomps: [
      ...listUsingWomp('RiverWomp', 'riverwomp.list-uses.read', origin(env, 'RIVERWOMP_URL')),
      ...listUsingWomp('ReaderWomp', 'readerwomp.list-uses.read', origin(env, 'READERWOMP_URL')),
    ],
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    userAgent: `OpmlWomp/${manifest.version} (+https://opml.wompland.com)`,
    allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORKS === 'true',
  };
}

function port(text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 65_535) {
    throw new Error(`PORT must be a port number, got "${text}"`);
  }
  return value;
}

/** The origin of a URL, or undefined when the variable is unset. */
function origin(
  env: NodeJS.ProcessEnv,
  key: 'APP_URL' | 'RIVERWOMP_URL' | 'READERWOMP_URL',
): string | undefined {
  const text = env[key];
  if (!text) return undefined;
  const url = URL.parse(text);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new Error(`${key} must be an http(s) URL, got "${text}"`);
  }
  return url.origin;
}

/** RiverWomp, when its client id is set, because that is how a list knows who asks for it. */
function sharingWomps(env: NodeJS.ProcessEnv): SharingWomp[] {
  const clientId = env.RIVERWOMP_CLIENT_ID;
  if (!clientId) return [];
  const url = origin(env, 'RIVERWOMP_URL');
  if (url === undefined) throw new Error('RIVERWOMP_CLIENT_ID needs RIVERWOMP_URL too');
  return [{ name: 'RiverWomp', url: url as Url, clientId }];
}

/** None when the womp's URL is not set. */
function listUsingWomp(name: string, scope: PersonScope, url: string | undefined): ListUsingWomp[] {
  return url === undefined ? [] : [{ name, url: url as Url, scope }];
}

function loadSignIn(env: NodeJS.ProcessEnv): OidcSettings | undefined {
  if (Object.entries(env).some(([key, value]) => key.startsWith('OIDC_') && value)) {
    return loadOidcConfig(env);
  }
  if (env.OPMLWOMP_OPEN === '1') return undefined;
  throw new Error(
    'Set the OIDC_* sign-in variables, or OPMLWOMP_OPEN=1 to let anyone manage the lists, for local use.',
  );
}
