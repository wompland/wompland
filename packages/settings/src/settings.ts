import { loadOidcConfig, type OidcSettings } from '@wompland/oidc-client';

export type Environment = Readonly<Record<string, string | undefined>>;

export function portIn(env: Environment, ownPort: number): number {
  const text = env.PORT;
  if (!text) return ownPort;
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`PORT must be a port number, got "${text}"`);
  }
  return port;
}

/** The origin of an address, or undefined when the variable is not set. */
export function originIn(env: Environment, variable: string): string | undefined {
  const text = env[variable];
  if (!text) return undefined;
  const url = URL.parse(text);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new Error(`${variable} must be an http(s) URL, got "${text}"`);
  }
  return url.origin;
}

/** How a womp is started without sign-in, for local use. */
export interface OpenSetting {
  /** The variable that is `1` then, such as `PINWOMP_OPEN`. */
  variable: string;
  /** What anyone can do then, such as `use the pins`. */
  lets: string;
}

/**
 * The sign-in settings, or undefined when the womp is open to anyone. APP_URL has a use without
 * sign-in too, so on its own it does not ask for sign-in.
 */
export function signInUnlessOpen(
  env: Environment,
  { variable, lets }: OpenSetting,
): OidcSettings | undefined {
  if (Object.entries(env).some(([name, value]) => name.startsWith('OIDC_') && value)) {
    return loadOidcConfig(env);
  }
  if (env[variable] === '1') return undefined;
  throw new Error(
    `Set the OIDC_* sign-in variables, or ${variable}=1 to let anyone ${lets}, for local use.`,
  );
}
