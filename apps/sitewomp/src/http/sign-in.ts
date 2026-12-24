import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and says what SiteWomp is. */
export function createSignIn({ signIn, dbPath }: Pick<Config, 'signIn' | 'dbPath'>): OidcClient {
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'sitewomp',
    silentSignIn: true,
    app: { name: 'SiteWomp', logoPath: '/favicon.svg', api: 'sitewomp' },
    agentScopes: ['sitewomp.sites.read', 'sitewomp.sites.write'],
  });
}
