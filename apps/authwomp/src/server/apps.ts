import type { MenuApp } from '../core/access.ts';
import { mayUse } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import type { AppDeps } from './app.ts';
import type { Store } from './store/store.ts';

/** The apps `user` may use, by name. An app with no home URL has nowhere to send them, so it is left out. */
export function appsFor(store: Store, user: User): MenuApp[] {
  const memberOf = store.groups.idsOf(user.id);
  return store.clients.list().flatMap(({ name, homeUrl, logoUrl, access }) => {
    if (homeUrl === undefined || !mayUse(user, memberOf, access)) return [];
    return [logoUrl === undefined ? { name, url: homeUrl } : { name, url: homeUrl, logo: logoUrl }];
  });
}

export function userMayUse(deps: AppDeps, user: User, client: Client): boolean {
  return mayUse(user, deps.store.groups.idsOf(user.id), client.access);
}
