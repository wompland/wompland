import { OidcClient } from '@wompland/oidc-client';
import type { Config } from './config.ts';

/** Signs people in with AuthWomp, and says what TubeWomp is. Undefined when it is off. */
export function createSignIn({ signIn }: Pick<Config, 'signIn'>): OidcClient | undefined {
  if (signIn === undefined) return undefined;
  return new OidcClient({
    config: signIn,
    cookiePrefix: 'tubewomp',
    silentSignIn: true,
    app: { name: 'TubeWomp', logoPath: '/favicon.svg', api: 'tubewomp' },
  });
}
