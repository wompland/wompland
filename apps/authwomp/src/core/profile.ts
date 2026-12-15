import type { Identity, User } from './account.ts';

/**
 * What makes a profile complete, and the one place each profile rule lives:
 * display names, usernames and the primary email. Every page, form and
 * endpoint that checks one of these uses the functions here, so they agree
 * on the rules and on the words for what is wrong.
 */

/** Something a profile needs before the person continues to an app. */
export type ProfileStep = 'username' | 'email';

export interface ProfileFacts {
  user: User;
  identities: Identity[];
  /** Whether AuthWomp has a mailer, without which it cannot verify an email. */
  canVerifyEmail: boolean;
}

/** What is missing from the profile: a username, and a verified email when one can be verified. */
export function missingFromProfile({
  user,
  identities,
  canVerifyEmail,
}: ProfileFacts): ProfileStep[] {
  const steps: ProfileStep[] = [];
  if (user.username === undefined) steps.push('username');
  if (canVerifyEmail && emailOf(user, identities) === undefined) steps.push('email');
  return steps;
}

export const DISPLAY_NAME_MAX = 80;

/**
 * A display name as people typed it or a sign-in service sent it: trimmed,
 * with each run of whitespace made one space. Undefined when nothing is left,
 * it runs past DISPLAY_NAME_MAX characters, or it holds control characters.
 */
export function parseDisplayName(raw: string): string | undefined {
  const name = raw.replace(/\s+/gu, ' ').trim();
  const length = [...name].length;
  if (length === 0 || length > DISPLAY_NAME_MAX || /\p{Cc}/u.test(name)) return undefined;
  return name;
}

export const USERNAME_MIN = 2;
export const USERNAME_MAX = 30;

/** Names that would pass for WompLand itself. */
const RESERVED_USERNAMES = new Set([
  'admin',
  'authwomp',
  'help',
  'official',
  'riverwomp',
  'root',
  'security',
  'support',
  'system',
  'tubewomp',
  'womp',
  'wompland',
]);

/**
 * A username as people typed it, lowercased and trimmed. It goes in URLs, so
 * only letters, digits and single hyphens between them are allowed. At
 * USERNAME_MAX characters it is always shorter than a user id, so a URL that
 * takes either one is never ambiguous.
 */
export function parseUsername(raw: string): string | undefined {
  const username = raw.trim().toLowerCase();
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) return undefined;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(username)) return undefined;
  return RESERVED_USERNAMES.has(username) ? undefined : username;
}

const SUGGESTION_SUFFIXES = ['', '-2', '-3', '-4', '-5', '-6', '-7', '-8', '-9'];

/**
 * Usernames to offer someone, best first, made from `sources` such as their
 * name and the part of their email before the @. Each source that makes a
 * valid username comes first as it is, then with -2 to -9 on the end.
 */
export function usernameSuggestions(sources: string[]): string[] {
  const bases = new Set(sources.flatMap((source) => parseUsername(slugOf(source)) ?? []));
  return SUGGESTION_SUFFIXES.flatMap((suffix) =>
    [...bases].flatMap((base) => parseUsername(withSuffix(base, suffix)) ?? []),
  );
}

/** Lowercase letters and digits, with single hyphens for everything else. Accents are dropped. */
function slugOf(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, USERNAME_MAX)
    .replace(/^-+|-+$/g, '');
}

function withSuffix(base: string, suffix: string): string {
  return base.slice(0, USERNAME_MAX - suffix.length).replace(/-+$/, '') + suffix;
}

/** What can be wrong with a name, username or email someone chose, said the same way everywhere. */
export const PROFILE_PROBLEMS = {
  'bad-name': `Names need 1 to ${DISPLAY_NAME_MAX} characters, with no control characters.`,
  'bad-username': `Usernames need ${USERNAME_MIN} to ${USERNAME_MAX} letters and digits, with single hyphens between them if you like. A few names are reserved.`,
  'username-taken': 'Someone else has that username.',
  'unknown-email': 'That is not one of your confirmed email addresses.',
} as const;
export type ProfileProblem = keyof typeof PROFILE_PROBLEMS;

/** A value someone chose, or the problem with it. */
export type Checked<T, P extends ProfileProblem = ProfileProblem> =
  { ok: true; value: T } | { ok: false; problem: P };

export function checkName(raw: string): Checked<string, 'bad-name'> {
  const name = parseDisplayName(raw);
  return name === undefined ? { ok: false, problem: 'bad-name' } : { ok: true, value: name };
}

/** `takenByOther` says whether someone else holds a valid username; the person's own counts as free. */
export function checkUsername(
  raw: string,
  takenByOther: (username: string) => boolean,
): Checked<string> {
  const username = parseUsername(raw);
  if (username === undefined) return { ok: false, problem: 'bad-username' };
  if (takenByOther(username)) return { ok: false, problem: 'username-taken' };
  return { ok: true, value: username };
}

/** A primary email must be one the person has verified. */
export function checkPrimaryEmail(raw: string, identities: Identity[]): Checked<string> {
  return verifiedEmailsOf(identities).includes(raw)
    ? { ok: true, value: raw }
    : { ok: false, problem: 'unknown-email' };
}

/**
 * The email Womps use for the person: their primary email while one of their
 * identities still has it verified, otherwise the first verified email of
 * the most recently used identity that has one.
 */
export function emailOf(user: User, identities: Identity[]): string | undefined {
  const verified = verifiedEmailsOf(identities);
  const { primaryEmail } = user;
  return primaryEmail !== undefined && verified.includes(primaryEmail) ? primaryEmail : verified[0];
}

/** Every verified email the person has, once each, most recently used first. */
export function verifiedEmailsOf(identities: Identity[]): string[] {
  return [...new Set(recentFirst(identities).flatMap((identity) => identity.verifiedEmails))];
}

/** Identities, the most recently used first. */
export function recentFirst(identities: Identity[]): Identity[] {
  return identities.toSorted((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}
