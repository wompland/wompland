import type { UserId } from './ids.ts';

export const PROVIDER_IDS = ['github', 'wordpress', 'email'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface User {
  id: UserId;
  name: string;
  picture?: string;
  isAdmin: boolean;
  createdAt: string;
}

/**
 * One way a user signs in. `subject` is the provider's id for the person:
 * the numeric account id for GitHub and WordPress.com, the address for email.
 */
export interface Identity {
  userId: UserId;
  provider: ProviderId;
  subject: string;
  /** Lowercased. */
  verifiedEmails: string[];
  username?: string;
  profileUrl?: string;
  createdAt: string;
  /** Picks the email and username that claims report. */
  lastUsedAt: string;
}

/** What a sign-in service told us, before it is attached to a user. */
export interface UpstreamProfile {
  provider: ProviderId;
  subject: string;
  name?: string;
  username?: string;
  picture?: string;
  profileUrl?: string;
  verifiedEmails: string[];
}

export interface Passkey {
  credentialId: string;
  userId: UserId;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: string[];
  name: string;
  createdAt: string;
}

export type AccountDecision =
  /** The identity is already known. */
  | { kind: 'signIn'; userId: UserId }
  /** Attach the identity to this user. */
  | { kind: 'link'; userId: UserId }
  /** A new user; the first one is an admin. */
  | { kind: 'create'; isAdmin: boolean }
  /** Someone is linking an identity that another user owns. */
  | { kind: 'conflict'; ownerId: UserId };

export interface AccountFacts {
  profile: UpstreamProfile;
  /** Who owns (provider, subject), if anyone. */
  identityOwner: UserId | undefined;
  /** Set when a signed-in user adds a sign-in from /account. */
  linkingUser: UserId | undefined;
  /** Users with any identity verified for the profile's emails. */
  verifiedEmailOwners: UserId[];
  userCount: number;
}

/** Decides which account an upstream sign-in belongs to. ARCHITECTURE.md lists the rules. */
export function resolveAccount(facts: AccountFacts): AccountDecision {
  const { identityOwner, linkingUser } = facts;
  if (identityOwner !== undefined) {
    if (linkingUser !== undefined && linkingUser !== identityOwner) {
      return { kind: 'conflict', ownerId: identityOwner };
    }
    return { kind: 'signIn', userId: identityOwner };
  }
  if (linkingUser !== undefined) return { kind: 'link', userId: linkingUser };
  const owners = new Set(facts.verifiedEmailOwners);
  const [onlyOwner] = owners;
  if (owners.size === 1 && onlyOwner !== undefined) return { kind: 'link', userId: onlyOwner };
  return { kind: 'create', isAdmin: facts.userCount === 0 };
}

/** How many ways a user has to sign in. A passkey counts, as does each linked identity. */
export interface SignInMethods {
  identities: number;
  passkeys: number;
}

/** A user keeps at least one way to sign in, so removing one never locks them out. */
export function canRemoveSignIn(methods: SignInMethods): boolean {
  return methods.identities + methods.passkeys > 1;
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
