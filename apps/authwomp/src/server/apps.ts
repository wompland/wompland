import type { MenuApp } from '../core/access.ts';
import { mayUse } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import { OAuthError } from '../core/errors.ts';
import type { UserId } from '../core/ids.ts';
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

/** What every app menu shows: the person's account, with `picture` if given, then the apps they may use. */
export function menuFor({ issuer, store }: AppDeps, user: User, picture?: string): MenuApp[] {
  const account = {
    name: 'Account',
    url: `${issuer}/account`,
    logo: picture ?? `${issuer}/mark.svg`,
  };
  return [account, ...appsFor(store, user)];
}

export function userMayUse(deps: AppDeps, user: User, client: Client): boolean {
  return mayUse(user, deps.store.groups.idsOf(user.id), client.access);
}

/** The person a grant is for, if they may still use the app. */
export function authorizedUser(deps: AppDeps, client: Client, grant: { userId: UserId }): User {
  const user = deps.store.accounts.get(grant.userId);
  if (!userMayUse(deps, user, client)) {
    throw new OAuthError('invalid_grant', `This account may not use ${client.name}.`);
  }
  return user;
}
