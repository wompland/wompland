import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and says what OpmlWomp is. Undefined when it is off. */
export function createSignIn({
  signIn,
  dbPath,
  sharingWomps,
}: Pick<Config, 'signIn' | 'dbPath' | 'sharingWomps'>): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'opmlwomp',
    silentSignIn: true,
    app: { name: 'OpmlWomp', logoPath: '/favicon.svg', api: 'opmlwomp' },
    appScopes: sharingWomps.length === 0 ? [] : ['riverwomp.lists.notify'],
  });
}
