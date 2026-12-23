import { z } from 'zod';
import type { ClientKey } from './own-secrets.ts';

/** The sign-in settings that an operator gives a womp. */
export interface OidcSettings {
  /**
   * The provider's base URL, such as `https://auth.wompland.com`. Without a trailing slash, also
   * for a provider that has one in its name.
   */
  issuer: string;
  clientId: string;
  /** Not needed at AuthWomp, where a womp can prove itself with its own key. */
  clientSecret?: string;
  /** This womp's public base URL with no trailing slash. The redirect URI is `<appUrl>/auth/callback`. */
  appUrl: string;
  /** The key that seals the session cookie. */
  sessionSecret?: string;
}

/** Everything a womp signs people in with. `withOwnSecrets` adds what the settings leave out. */
export interface OidcConfig extends OidcSettings {
  sessionSecret: string;
  /** What the womp proves itself with, the newest first. Published, without its private half. */
  clientKeys?: ClientKey[];
  /** Where sessions are kept over a restart, for a provider whose refresh tokens work once. */
  sessionsFile?: string;
}

/** Where a womp publishes its document. The address is also its client id, unless it was given one. */
export const DOCUMENT_PATH = '/auth/client.json';

const VARIABLES = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'APP_URL',
  'SESSION_SECRET',
] as const;

export const withoutTrailingSlashes = (url: string) => url.replace(/\/+$/, '');
const webUrl = z.url({ protocol: /^https?$/ });
/** An `.env` file has the variables that are not filled in as empty ones. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const environmentSchema = z.object({
  OIDC_ISSUER: webUrl.transform(withoutTrailingSlashes),
  OIDC_CLIENT_ID: optional(z.string()),
  OIDC_CLIENT_SECRET: optional(z.string()),
  APP_URL: webUrl.transform((url) => withoutTrailingSlashes(new URL(url).href)),
  SESSION_SECRET: optional(z.string().min(32, 'SESSION_SECRET needs at least 32 characters')),
});

/**
 * Reads sign-in settings from the environment. Sign-in is off, and this
 * returns undefined, when none of its variables are set. Throws a readable
 * error when some are set and others are missing or invalid.
 */
export function loadOidcConfig(env: Record<string, string | undefined>): OidcSettings | undefined {
  if (VARIABLES.every((name) => !env[name])) return undefined;
  const result = environmentSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid sign-in configuration:\n${z.prettifyError(result.error)}`);
  }
  const vars = result.data;
  const settings: OidcSettings = {
    issuer: vars.OIDC_ISSUER,
    clientId: vars.OIDC_CLIENT_ID ?? vars.APP_URL + DOCUMENT_PATH,
    appUrl: vars.APP_URL,
  };
  if (vars.OIDC_CLIENT_SECRET !== undefined) settings.clientSecret = vars.OIDC_CLIENT_SECRET;
  if (vars.SESSION_SECRET !== undefined) settings.sessionSecret = vars.SESSION_SECRET;
  return settings;
}
