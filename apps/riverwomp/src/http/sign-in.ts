import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and asks to see their lists at the other womps. Undefined when it is off. */
export function createSignIn(
  { signIn, listWomps, dbPath }: Pick<Config, 'signIn' | 'listWomps' | 'dbPath'>,
  fetchFn: typeof fetch = fetch,
): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'riverwomp',
    silentSignIn: true,
    app: { name: 'RiverWomp', logoPath: '/favicon.svg', api: 'riverwomp' },
    wompScopes: listWomps.map(({ scope }) => scope),
    fetch: fetchFn,
  });
}
