import type { User } from '../core/account.ts';
import type { Claims, Scope } from '../core/claims.ts';
import { claimsFor } from '../core/claims.ts';
import type { Store } from './store/store.ts';

/** The claims `scopes` allow about `user`, from what the store knows of them now. */
export function claimsOf(store: Store, user: User, scopes: Scope[]): Claims {
  return claimsFor(
    {
      user,
      identities: store.accounts.listIdentities(user.id),
      groupNames: store.groups.namesOf(user.id),
    },
    scopes,
  );
}
