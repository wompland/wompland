import { resolve } from 'node:path';
import type { OidcSettings } from '@wompland/oidc-client';
import { originIn, portIn, signInUnlessOpen } from '@wompland/settings';

import manifest from '../package.json' with { type: 'json' };

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Sign-in with AuthWomp. When undefined, anyone can use the pins, which PINWOMP_OPEN=1 allows. */
  signIn: OidcSettings | undefined;
  /** The origin that browsers reach this server at, from APP_URL. When undefined, each request's own. */
  publicOrigin: string | undefined;
  /** Whether to send traces and metrics. The OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
  userAgent: string;
  /** Lets addresses on loopback and the LAN through. For local development only. */
  allowPrivateNetworks: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: portIn(env, 8796),
    host: env.HOST ?? '0.0.0.0',
    dbPath: resolve(env.PINWOMP_DB || 'data/pinwomp.db'),
    signIn: signInUnlessOpen(env, { variable: 'PINWOMP_OPEN', lets: 'use the pins' }),
    publicOrigin: originIn(env, 'APP_URL'),
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    userAgent: `PinWomp/${manifest.version} (+https://pin.wompland.com)`,
    allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORKS === 'true',
  };
}
