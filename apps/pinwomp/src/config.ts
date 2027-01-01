import { resolve } from 'node:path';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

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
    port: port(env.PORT || '8796'),
    host: env.HOST ?? '0.0.0.0',
    dbPath: resolve(env.PINWOMP_DB || 'data/pinwomp.db'),
    signIn: loadSignIn(env),
    publicOrigin: publicOrigin(env.APP_URL),
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    userAgent: `PinWomp/${manifest.version} (+https://pin.wompland.com)`,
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

function publicOrigin(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const url = URL.parse(text);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new Error(`APP_URL must be an http(s) URL, got "${text}"`);
  }
  return url.origin;
}

function loadSignIn(env: NodeJS.ProcessEnv): OidcSettings | undefined {
  if (Object.entries(env).some(([key, value]) => key.startsWith('OIDC_') && value)) {
    return loadOidcConfig(env);
  }
  if (env.PINWOMP_OPEN === '1') return undefined;
  throw new Error(
    'Set the OIDC_* sign-in variables, or PINWOMP_OPEN=1 to let anyone use the pins, for local use.',
  );
}
