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
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  name: string;
  createdAt: string;
}
