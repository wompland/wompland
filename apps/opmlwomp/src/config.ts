import { resolve } from 'node:path';
import type { PersonScope, Url } from '@wompland/domain';
import type { OidcSettings } from '@wompland/oidc-client';
import { originIn, portIn, signInUnlessOpen } from '@wompland/settings';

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
    port: portIn(env, 8791),
    host: env.HOST ?? '0.0.0.0',
    dbPath: resolve(env.OPMLWOMP_DB || 'data/opmlwomp.db'),
    signIn: signInUnlessOpen(env, { variable: 'OPMLWOMP_OPEN', lets: 'manage the lists' }),
    publicOrigin: originIn(env, 'APP_URL'),
    riverWompOrigin: originIn(env, 'RIVERWOMP_URL'),
    sharingWomps: sharingWomps(env),
    listUsingWomps: [
      ...listUsingWomp('RiverWomp', 'riverwomp.list-uses.read', originIn(env, 'RIVERWOMP_URL')),
      ...listUsingWomp('ReaderWomp', 'readerwomp.list-uses.read', originIn(env, 'READERWOMP_URL')),
    ],
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    userAgent: `OpmlWomp/${manifest.version} (+https://opml.wompland.com)`,
    allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORKS === 'true',
  };
}

/** RiverWomp, when its client id is set, because that is how a list knows who asks for it. */
function sharingWomps(env: NodeJS.ProcessEnv): SharingWomp[] {
  const clientId = env.RIVERWOMP_CLIENT_ID;
  if (!clientId) return [];
  const url = originIn(env, 'RIVERWOMP_URL');
  if (url === undefined) throw new Error('RIVERWOMP_CLIENT_ID needs RIVERWOMP_URL too');
  return [{ name: 'RiverWomp', url: url as Url, clientId }];
}

/** None when the womp's URL is not set. */
function listUsingWomp(name: string, scope: PersonScope, url: string | undefined): ListUsingWomp[] {
  return url === undefined ? [] : [{ name, url: url as Url, scope }];
}
