import type { User } from '../core/account.ts';
import { parseDisplayName, parseUsername, usernameSuggestions } from '../core/account.ts';
import { latestVerifiedEmail } from '../core/claims.ts';
import type { Store } from './store/store.ts';

/** What can be wrong with a name or username someone typed, said the same way everywhere. */
export const PROFILE_PROBLEMS = {
  'bad-name': 'Names need 1 to 80 characters, with no control characters.',
  'bad-username':
    'Usernames need 2 to 30 letters and digits, with single hyphens between them if you like. A few names are reserved.',
  'username-taken': 'Someone else has that username.',
} as const;
export type ProfileProblem = keyof typeof PROFILE_PROBLEMS;

export type Checked<T> = { ok: true; value: T } | { ok: false; problem: ProfileProblem };

export function checkName(raw: string): Checked<string> {
  const name = parseDisplayName(raw);
  return name === undefined ? { ok: false, problem: 'bad-name' } : { ok: true, value: name };
}

/** A username `user` may take. Their own current one counts as free. */
export function checkUsername(store: Store, user: User, raw: string): Checked<string> {
  const username = parseUsername(raw);
  if (username === undefined) return { ok: false, problem: 'bad-username' };
  const holder = store.accounts.findByUsername(username);
  if (holder !== undefined && holder.id !== user.id)
    return { ok: false, problem: 'username-taken' };
  return { ok: true, value: username };
}

/** The first free username made from the person's name or email, if any is. */
export function suggestedUsername(store: Store, user: User): string | undefined {
  const email = latestVerifiedEmail(store.accounts.listIdentities(user.id));
  const sources = email === undefined ? [user.name] : [user.name, email.split('@')[0] ?? ''];
  return usernameSuggestions(sources).find(
    (username) => store.accounts.findByUsername(username) === undefined,
  );
}
