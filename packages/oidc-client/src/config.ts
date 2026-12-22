import { z } from 'zod';

export interface OidcConfig {
  /** The provider's base URL with no trailing slash, such as `https://auth.wompland.com`. */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** This womp's public base URL with no trailing slash. The redirect URI is `<appUrl>/auth/callback`. */
  appUrl: string;
  /** The key that seals the session cookie. */
  sessionSecret: string;
}

const VARIABLES = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'APP_URL',
  'SESSION_SECRET',
] as const;

const withoutTrailingSlashes = (url: string) => url.replace(/\/+$/, '');
const webUrl = z.url({ protocol: /^https?$/ });

const environmentSchema = z.object({
  OIDC_ISSUER: webUrl.transform(withoutTrailingSlashes),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  APP_URL: webUrl.transform((url) => withoutTrailingSlashes(new URL(url).href)),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET needs at least 32 characters'),
});

/**
 * Reads sign-in settings from the environment. Sign-in is off, and this
 * returns undefined, when none of its variables are set. Throws a readable
 * error when some are set and others are missing or invalid.
 */
export function loadOidcConfig(env: Record<string, string | undefined>): OidcConfig | undefined {
  if (VARIABLES.every((name) => !env[name])) return undefined;
  const result = environmentSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid sign-in configuration:\n${z.prettifyError(result.error)}`);
  }
  const vars = result.data;
  return {
    issuer: vars.OIDC_ISSUER,
    clientId: vars.OIDC_CLIENT_ID,
    clientSecret: vars.OIDC_CLIENT_SECRET,
    appUrl: vars.APP_URL,
    sessionSecret: vars.SESSION_SECRET,
  };
}
