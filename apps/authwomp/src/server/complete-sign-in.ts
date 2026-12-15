import type { Context } from 'hono';
import { z } from 'zod';
import type { AccountDecision, UpstreamProfile, User } from '../core/account.ts';
import { resolveAccount } from '../core/account.ts';
import { parseDisplayName } from '../core/profile.ts';
import type { UserId } from '../core/ids.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import type { Sessions } from './session.ts';
import type { Store } from './store/store.ts';
import { continueAfterSignIn } from './account-steps.ts';

/** Where a sign-in goes once the person has proved who they are. */
export interface SignInTarget {
  returnTo: string;
  /** Set when a signed-in user is adding this sign-in to their account. */
  linkingUserId?: UserId | undefined;
  /** Makes the sign-in's verified email the account's primary email. */
  makesPrimaryEmail?: boolean | undefined;
}

export const signInTargetSchema = z.object({
  returnTo: z.string(),
  linkingUserId: z
    .string()
    .optional()
    .transform((id) => id as UserId | undefined),
  makesPrimaryEmail: z.boolean().optional(),
});

/**
 * Applies resolveAccount to a confirmed upstream profile: signs the browser
 * in, or attaches the sign-in to the account that is linking it. A person
 * signing in whose account still needs a username or email goes to the
 * welcome page before the target.
 */
export function completeSignIn(
  c: Context,
  { deps, sessions }: { deps: AppDeps; sessions: Sessions },
  profile: UpstreamProfile,
  target: SignInTarget,
): Response | Promise<Response> {
  const { store } = deps;
  const { linkingUserId } = target;
  const current = sessions.current(c);
  if (linkingUserId !== undefined && current?.user.id !== linkingUserId) {
    return signInFailed(
      c,
      'Open the link in the browser where you are signed in to add this sign-in to your account.',
      403,
    );
  }
  const decision = resolveAccount({
    profile,
    identityOwner: store.accounts.findIdentityOwner(profile.provider, profile.subject),
    linkingUser: linkingUserId,
    verifiedEmailOwners: store.accounts.findVerifiedEmailOwners(profile.verifiedEmails),
    userCount: store.accounts.count(),
  });
  deps.metrics.signIn(profile.provider, decision.kind);
  if (decision.kind === 'conflict') return alreadyLinked(c, current?.user);
  const userId = recordSignIn(store, profile, decision);
  const [email] = profile.verifiedEmails;
  if (target.makesPrimaryEmail === true && email !== undefined) {
    store.accounts.setPrimaryEmail(userId, email);
  }
  if (linkingUserId !== undefined) return c.redirect(target.returnTo);
  sessions.start(c, userId);
  return c.redirect(continueAfterSignIn(deps, store.accounts.get(userId), target.returnTo));
}

/** Records the sign-in on the account it belongs to, which may be new, and returns that account. */
function recordSignIn(
  store: Store,
  profile: UpstreamProfile,
  decision: Exclude<AccountDecision, { kind: 'conflict' }>,
): UserId {
  if (decision.kind === 'create') {
    const { isAdmin } = decision;
    return store.accounts.signUp(
      { name: displayName(profile), picture: profile.picture, isAdmin },
      profile,
    ).id;
  }
  store.accounts.recordIdentity(decision.userId, profile);
  return decision.userId;
}

function alreadyLinked(c: Context, user: User | undefined) {
  return c.html(
    messagePage({
      title: 'Already linked',
      user,
      message:
        'That sign-in belongs to another WompLand account. Sign in with it to use that account instead.',
      next: { href: '/account', label: 'Back to your account' },
    }),
    409,
  );
}

/** The first usable name the sign-in service offers. People can change it from /account. */
function displayName(profile: UpstreamProfile): string {
  const candidates = [profile.name, profile.username, profile.verifiedEmails[0]?.split('@')[0]];
  for (const candidate of candidates) {
    const name = candidate === undefined ? undefined : parseDisplayName(candidate);
    if (name !== undefined) return name;
  }
  return 'Womper';
}

export function signInFailed(c: Context, message: string, status: 400 | 403 | 502 = 400) {
  return c.html(
    messagePage({ title: 'Sign-in failed', message, next: { href: '/login', label: 'Try again' } }),
    status,
  );
}
