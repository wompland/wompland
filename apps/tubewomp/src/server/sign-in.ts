import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';
import type { Config } from './config.ts';

/** Signs people in with AuthWomp, and says what TubeWomp is. Undefined when it is off. */
export function createSignIn({
  signIn,
  databasePath,
}: Pick<Config, 'signIn' | 'databasePath'>): OidcClient | undefined {
  if (signIn === undefined) return undefined;
  return new OidcClient({
    config: withOwnSecrets(signIn, `${databasePath}.sign-in.json`),
    cookiePrefix: 'tubewomp',
    silentSignIn: true,
    app: { name: 'TubeWomp', logoPath: '/favicon.svg', api: 'tubewomp' },
  });
}
