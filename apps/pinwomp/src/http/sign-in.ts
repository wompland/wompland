import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and says what PinWomp is. Undefined when it is off. */
export function createSignIn({
  signIn,
  dbPath,
}: Pick<Config, 'signIn' | 'dbPath'>): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'pinwomp',
    silentSignIn: true,
    app: { name: 'PinWomp', logoPath: '/favicon.svg', api: 'pinwomp' },
    agentScopes: ['pinwomp.pins.read', 'pinwomp.pins.write'],
  });
}
