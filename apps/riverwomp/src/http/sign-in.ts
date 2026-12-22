import { OidcClient } from '@wompland/oidc-client';

import type { Config } from '../config.ts';

/** Signs people in with AuthWomp, and asks to see their lists at the other womps. Undefined when it is off. */
export function createSignIn(
  { signIn, listWomps }: Pick<Config, 'signIn' | 'listWomps'>,
  fetchFn: typeof fetch = fetch,
): OidcClient | undefined {
  if (!signIn) return undefined;
  return new OidcClient({
    config: signIn,
    cookiePrefix: 'riverwomp',
    silentSignIn: true,
    app: { name: 'RiverWomp', logoPath: '/favicon.svg' },
    wompScopes: listWomps.map(({ scope }) => scope),
    fetch: fetchFn,
  });
}
