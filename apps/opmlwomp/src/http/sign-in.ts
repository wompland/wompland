import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and says what OpmlWomp is. Undefined when it is off. */
export function createSignIn({
  signIn,
  dbPath,
  sharingWomps,
  listUsingWomps,
}: Pick<Config, 'signIn' | 'dbPath' | 'sharingWomps' | 'listUsingWomps'>): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'opmlwomp',
    silentSignIn: true,
    app: { name: 'OpmlWomp', logoPath: '/favicon.svg', api: 'opmlwomp' },
    wompScopes: listUsingWomps.map(({ scope }) => scope),
    appScopes: sharingWomps.length === 0 ? [] : ['riverwomp.lists.notify'],
  });
}
