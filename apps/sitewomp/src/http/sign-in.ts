import { OidcClient, withOwnSecrets, type FetchWithToken } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

const MAIL_SCOPE = 'authwomp.people.email';

/** Signs people in with AuthWomp, and says what SiteWomp is. */
export function createSignIn({ signIn, dbPath }: Pick<Config, 'signIn' | 'dbPath'>): OidcClient {
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'sitewomp',
    silentSignIn: true,
    app: { name: 'SiteWomp', logoPath: '/favicon.svg', api: 'sitewomp' },
    appScopes: [MAIL_SCOPE],
    agentScopes: ['sitewomp.sites.read', 'sitewomp.sites.write'],
  });
}

/**
 * Calls AuthWomp to email people. It looks at the address of AuthWomp only then, because that of
 * another provider can have a path, and SiteWomp works with one too.
 */
export function mailCaller(signIn: OidcClient, issuer: string): FetchWithToken {
  return async (path, request) => signIn.destination(issuer).asApp(MAIL_SCOPE)(path, request);
}
