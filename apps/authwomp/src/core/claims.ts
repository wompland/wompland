import type { Identity, User } from './account.ts';
import type { UserId } from './ids.ts';

export const SCOPES = ['openid', 'profile', 'email'] as const;
export type Scope = (typeof SCOPES)[number];

export interface Claims {
  sub: UserId;
  name?: string;
  preferred_username?: string;
  picture?: string;
  profile?: string;
  email?: string;
  email_verified?: true;
}

/**
 * The claims `scopes` allow about `user`. The profile URL and email come from
 * the most recently used identity that has one. `preferred_username` is only
 * ever the WompLand username, never a GitHub or WordPress.com login.
 */
export function claimsFor(user: User, identities: Identity[], scopes: Scope[]): Claims {
  const claims: Claims = { sub: user.id };
  if (scopes.includes('profile')) {
    claims.name = user.name;
    if (user.username !== undefined) claims.preferred_username = user.username;
    if (user.picture !== undefined) claims.picture = user.picture;
    const profile = recentFirst(identities).find(
      (identity) => identity.profileUrl !== undefined,
    )?.profileUrl;
    if (profile !== undefined) claims.profile = profile;
  }
  if (scopes.includes('email')) {
    const email = latestVerifiedEmail(identities);
    if (email !== undefined) {
      claims.email = email;
      claims.email_verified = true;
    }
  }
  return claims;
}

/** The person's email: the first verified one of the most recently used identity that has one. */
export function latestVerifiedEmail(identities: Identity[]): string | undefined {
  return recentFirst(identities).find((identity) => identity.verifiedEmails.length > 0)
    ?.verifiedEmails[0];
}

function recentFirst(identities: Identity[]): Identity[] {
  return identities.toSorted((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}
