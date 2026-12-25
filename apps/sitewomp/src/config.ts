import { join, resolve } from 'node:path';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

export interface Config {
  port: number;
  host: string;
  /** The database, git folders, deploy keys and releases. No build may see this folder. */
  dataDir: string;
  workspaceDir: string;
  dbPath: string;
  signIn: OidcSettings;
  /** Every site is on a subdomain of this one. */
  sitesUrl: string;
  builderUrl: string;
  /** Whether a post can cite a page on a private network, for local development. */
  allowPrivateNetworks: boolean;
  /** Whether to send traces and metrics. The OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const signIn = loadOidcConfig(env);
  if (signIn === undefined) {
    throw new Error('Set OIDC_ISSUER to the address of AuthWomp, and APP_URL to this one’s own.');
  }
  const dataDir = resolve(env.SITEWOMP_DATA || 'data');
  const sitesUrl = originIn(env, 'SITES_URL');
  if (canSetCookiesFor(new URL(sitesUrl), new URL(signIn.appUrl))) {
    throw new Error(
      'SITES_URL must be another domain than APP_URL, away from where people sign in.',
    );
  }
  return {
    port: port(env.PORT || '8794'),
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    workspaceDir: workspaceDir(env),
    dbPath: join(dataDir, 'sitewomp.db'),
    signIn,
    sitesUrl,
    builderUrl: originIn(env, 'BUILDER_URL'),
    allowPrivateNetworks: env.ALLOW_PRIVATE_NETWORKS === 'true',
    telemetry: Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT),
  };
}

/** A page can set cookies for the domains above its own. Browsers make an exception of localhost. */
function canSetCookiesFor({ hostname: sites }: URL, { hostname: app }: URL): boolean {
  return `.${app}`.endsWith(`.${sites}`) || (app !== 'localhost' && sites.endsWith(`.${app}`));
}

export interface BuilderConfig {
  port: number;
  workspaceDir: string;
  /**
   * Whether nothing else runs in the container. The builder is then root there, and keeps the sites
   * apart. Without it the builder is only for sites that you trust, such as on your own computer.
   */
  isAlone: boolean;
}

export function loadBuilderConfig(env: NodeJS.ProcessEnv = process.env): BuilderConfig {
  return {
    port: port(env.PORT || '8795'),
    workspaceDir: workspaceDir(env),
    isAlone: env.BUILDER_ALONE === '1',
  };
}

const workspaceDir = (env: NodeJS.ProcessEnv) => resolve(env.SITEWOMP_WORKSPACE || 'workspace');

function port(text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 65_535) {
    throw new Error(`PORT must be a port number, got "${text}"`);
  }
  return value;
}

function originIn(env: NodeJS.ProcessEnv, key: 'SITES_URL' | 'BUILDER_URL'): string {
  const url = URL.parse(env[key] ?? '');
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new Error(`${key} must be an http(s) URL, got "${env[key] ?? ''}"`);
  }
  return url.origin;
}
