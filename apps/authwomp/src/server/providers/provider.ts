import type { z } from 'zod';
import type { UpstreamProfile } from '../../core/account.ts';

export type Fetch = typeof fetch;

/** A sign-in service that AuthWomp sends people to with OAuth 2.0. */
export interface OAuthProvider {
  id: 'github' | 'wordpress';
  /** The name people know it by, such as "GitHub". */
  label: string;
  /** `codeChallenge` is the S256 PKCE challenge of the verifier `fetchProfile` is given. */
  authorizationUrl(state: string, redirectUri: string, codeChallenge: string): string;
  /** Exchanges the code the service sent back for what it says about the person. */
  fetchProfile(code: string, redirectUri: string, codeVerifier: string): Promise<UpstreamProfile>;
}

/** The sign-in service failed or answered with something unexpected. */
export class UpstreamError extends Error {}

/** Fetches JSON from a sign-in service and parses it with `schema`. */
export async function fetchJson<T>(
  fetcher: Fetch,
  url: string,
  init: RequestInit,
  schema: z.ZodType<T, unknown>,
): Promise<T> {
  const response = await fetcher(url, init);
  if (!response.ok) {
    throw new UpstreamError(`${url} answered ${response.status}: ${await response.text()}`);
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success)
    throw new UpstreamError(`${url} answered unexpected JSON: ${parsed.error.message}`);
  return parsed.data;
}
