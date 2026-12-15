import type { User } from '../core/account.ts';
import type { Checked, ProfileStep } from '../core/profile.ts';
import {
  checkPrimaryEmail,
  emailOf,
  checkUsername,
  missingFromProfile,
  usernameSuggestions,
} from '../core/profile.ts';
import type { AppDeps } from './app.ts';
import type { Store } from './store/store.ts';

/** What `user`'s profile is missing, by core's missingFromProfile. */
export function missingSteps(deps: AppDeps, user: User): ProfileStep[] {
  return missingFromProfile({
    user,
    identities: deps.store.accounts.listIdentities(user.id),
    canVerifyEmail: deps.mailer !== undefined,
  });
}

/** Whether `user` could take a username now. */
export function usernameCheck(store: Store, user: User, raw: string): Checked<string> {
  return checkUsername(raw, (username) => {
    const holder = store.accounts.findByUsername(username);
    return holder !== undefined && holder.id !== user.id;
  });
}

/** Gives `user` the username if they may take it, freeing their old one. */
export function saveUsername(store: Store, user: User, raw: string): Checked<string> {
  const username = usernameCheck(store, user, raw);
  if (username.ok) store.accounts.setUsername(user.id, username.value);
  return username;
}

/** Makes one of `user`'s verified emails their primary email. */
export function savePrimaryEmail(store: Store, user: User, raw: string): Checked<string> {
  const email = checkPrimaryEmail(raw, store.accounts.listIdentities(user.id));
  if (email.ok) store.accounts.setPrimaryEmail(user.id, email.value);
  return email;
}

/** The first free username made from the person's name or email, if any is. */
export function suggestedUsername(store: Store, user: User): string | undefined {
  const email = emailOf(user, store.accounts.listIdentities(user.id));
  const sources = email === undefined ? [user.name] : [user.name, email.split('@')[0] ?? ''];
  return usernameSuggestions(sources).find((username) => usernameCheck(store, user, username).ok);
}
