import { z } from 'zod';
import type { UpstreamProfile } from '../../core/account.ts';
import type { OAuthCredentials } from '../config.ts';
import type { Fetch, OAuthProvider } from './provider.ts';
import { fetchJson, UpstreamError } from './provider.ts';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const API = 'https://api.github.com';

const tokenSchema = z.union([
  z.object({ access_token: z.string() }),
  z.object({ error: z.string(), error_description: z.string().optional() }),
]);
const userSchema = z.object({
  id: z.number(),
  login: z.string(),
  name: z.string().nullable(),
  avatar_url: z.string().nullable(),
  html_url: z.string(),
});
const emailsSchema = z.array(
  z.object({ email: z.string(), verified: z.boolean(), primary: z.boolean() }),
);

export function gitHubProvider(credentials: OAuthCredentials, fetcher: Fetch): OAuthProvider {
  return {
    id: 'github',
    label: 'GitHub',
    authorizationUrl(state, redirectUri, codeChallenge) {
      const params = new URLSearchParams({
        client_id: credentials.clientId,
        redirect_uri: redirectUri,
        scope: 'read:user user:email',
        state,
        allow_signup: 'true',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      return `${AUTHORIZE_URL}?${params.toString()}`;
    },
    async fetchProfile(code, redirectUri, codeVerifier) {
      const accessToken = await exchangeCode(credentials, fetcher, {
        code,
        redirectUri,
        codeVerifier,
      });
      const headers = {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${accessToken}`,
        'user-agent': 'AuthWomp',
      };
      const user = await fetchJson(fetcher, `${API}/user`, { headers }, userSchema);
      const emails = await fetchJson(fetcher, `${API}/user/emails`, { headers }, emailsSchema);
      const profile: UpstreamProfile = {
        provider: 'github',
        subject: String(user.id),
        username: user.login,
        profileUrl: user.html_url,
        // GitHub lists unverified addresses too; only verified ones may match an account.
        verifiedEmails: emails
          .filter((email) => email.verified)
          .toSorted((a, b) => Number(b.primary) - Number(a.primary))
          .map((email) => email.email.toLowerCase()),
      };
      if (user.name !== null && user.name !== '') profile.name = user.name;
      if (user.avatar_url !== null) profile.picture = user.avatar_url;
      return profile;
    },
  };
}

async function exchangeCode(
  credentials: OAuthCredentials,
  fetcher: Fetch,
  grant: { code: string; redirectUri: string; codeVerifier: string },
): Promise<string> {
  const token = await fetchJson(
    fetcher,
    TOKEN_URL,
    {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        code: grant.code,
        redirect_uri: grant.redirectUri,
        code_verifier: grant.codeVerifier,
      }),
    },
    tokenSchema,
  );
  // GitHub reports a bad code with status 200 and an error field.
  if ('error' in token) throw new UpstreamError(`GitHub refused the code: ${token.error}`);
  return token.access_token;
}
