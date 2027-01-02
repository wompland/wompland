import { join, resolve } from 'node:path';
import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';
import { originIn, portIn } from '@wompland/settings';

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
  const sitesUrl = requiredOrigin(env, 'SITES_URL');
  if (canSetCookiesFor(new URL(sitesUrl), new URL(signIn.appUrl))) {
    throw new Error(
      'SITES_URL must be another domain than APP_URL, away from where people sign in.',
    );
  }
  return {
    port: portIn(env, 8794),
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    workspaceDir: workspaceDir(env),
    dbPath: join(dataDir, 'sitewomp.db'),
    signIn,
    sitesUrl,
    builderUrl: requiredOrigin(env, 'BUILDER_URL'),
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
    port: portIn(env, 8795),
    workspaceDir: workspaceDir(env),
    isAlone: env.BUILDER_ALONE === '1',
  };
}

const workspaceDir = (env: NodeJS.ProcessEnv) => resolve(env.SITEWOMP_WORKSPACE || 'workspace');

function requiredOrigin(env: NodeJS.ProcessEnv, key: 'SITES_URL' | 'BUILDER_URL'): string {
  const origin = originIn(env, key);
  if (origin === undefined) throw new Error(`Set ${key} to an http(s) URL.`);
  return origin;
}
