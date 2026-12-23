import { z } from 'zod';

/** Who is signed in, from the claims AuthWomp gives for the `openid profile email` scopes. */
export interface SignedInUser {
  /** The account id: the only claim to key on. */
  sub: string;
  /** When the provider last confirmed these claims, in seconds since the epoch. */
  confirmedAt: number;
  name?: string;
  /**
   * Fit for a public address. Unique to this person, but they can change it, and someone else may
   * then take it.
   */
  username?: string;
  email?: string;
  picture?: string;
}

const userSchema: z.ZodType<SignedInUser, unknown> = z.object({
  sub: z.string(),
  confirmedAt: z.number(),
  name: z.string().exactOptional(),
  username: z.string().exactOptional(),
  email: z.string().exactOptional(),
  picture: z.string().exactOptional(),
});

export const sessionSchema = z.object({
  /** Names the person, and is the hint the provider wants at sign-out. Verified when we got it. */
  idToken: z.string(),
  accessToken: z.string(),
  /** Without one the provider cannot be asked again, so the session is short. */
  refreshToken: z.string().exactOptional(),
  /** Who signed in, when the ID token alone does not give their name and username. */
  user: userSchema.exactOptional(),
  /** When the provider last said the person may use the womp, in seconds since the epoch. */
  checkedAt: z.number(),
  /** When the session ends however often it is rechecked. */
  expiresAt: z.number(),
});

/** A sign-in, as the session cookie holds it, or with the tokens from a later check. */
export type Session = z.infer<typeof sessionSchema>;
