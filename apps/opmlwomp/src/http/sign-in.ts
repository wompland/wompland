import { OidcClient } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and says what OpmlWomp is. Undefined when it is off. */
export function createSignIn({ signIn }: Pick<Config, 'signIn'>): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: signIn,
    cookiePrefix: 'opmlwomp',
    silentSignIn: true,
    app: { name: 'OpmlWomp', logoPath: '/favicon.svg', api: 'opmlwomp' },
  });
}
