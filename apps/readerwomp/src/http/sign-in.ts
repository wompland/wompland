import { OidcClient, withOwnSecrets } from '@wompland/oidc-client';

import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import { CONNECTION_SCOPES } from '../permissions.ts';
import { personId } from '../person.ts';

/** Signs people in with AuthWomp, keeps the connections they agree to, and says what ReaderWomp is. */
export function createSignIn(
  { signIn, dbPath }: Pick<Config, 'signIn' | 'dbPath'>,
  { setups }: Pick<Store, 'setups'>,
): OidcClient {
  return new OidcClient({
    config: withOwnSecrets(signIn, `${dbPath}.sign-in.json`),
    cookiePrefix: 'readerwomp',
    silentSignIn: true,
    app: { name: 'ReaderWomp', logoPath: '/favicon.svg', api: 'readerwomp' },
    connectionScopes: CONNECTION_SCOPES,
    keepConnection: ({ sub, refreshToken, scopes }) =>
      setups.keepConnection(personId(sub), { refreshToken, scopes, connectedAt: new Date() }),
  });
}
