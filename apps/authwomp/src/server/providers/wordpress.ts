import { z } from 'zod';
import type { UpstreamProfile } from '../../core/account.ts';
import type { OAuthCredentials } from '../config.ts';
import type { Fetch, OAuthProvider } from './provider.ts';
import { fetchJson } from './provider.ts';

const AUTHORIZE_URL = 'https://public-api.wordpress.com/oauth2/authorize';
const TOKEN_URL = 'https://public-api.wordpress.com/oauth2/token';
const ME_URL = 'https://public-api.wordpress.com/rest/v1.1/me';

const tokenSchema = z.object({ access_token: z.string() });
const meSchema = z.object({
  ID: z.number(),
  display_name: z.string().nullable().optional(),
  username: z.string(),
  avatar_URL: z.string().nullable().optional(),
  profile_URL: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  email_verified: z.boolean().optional(),
});

/**
 * WordPress.com sign-in. It ignores the PKCE challenge and verifier: WordPress.com's
 * OAuth2 endpoints do not support PKCE (https://developer.wordpress.com/docs/oauth2/).
 */
export function wordPressProvider(credentials: OAuthCredentials, fetcher: Fetch): OAuthProvider {
  return {
    id: 'wordpress',
    label: 'WordPress.com',
    authorizationUrl(state, redirectUri) {
      const params = new URLSearchParams({
        client_id: credentials.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'auth',
        state,
      });
      return `${AUTHORIZE_URL}?${params.toString()}`;
    },
    async fetchProfile(code, redirectUri) {
      const token = await fetchJson(
        fetcher,
        TOKEN_URL,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: credentials.clientId,
            client_secret: credentials.clientSecret,
            redirect_uri: redirectUri,
            code,
            grant_type: 'authorization_code',
          }),
        },
        tokenSchema,
      );
      const me = await fetchJson(
        fetcher,
        ME_URL,
        { headers: { authorization: `Bearer ${token.access_token}` } },
        meSchema,
      );
      return profileOf(me);
    },
  };
}

function profileOf(me: z.infer<typeof meSchema>): UpstreamProfile {
  const profile: UpstreamProfile = {
    provider: 'wordpress',
    subject: String(me.ID),
    username: me.username,
    verifiedEmails: me.email_verified === true && me.email ? [me.email.toLowerCase()] : [],
  };
  if (me.display_name) profile.name = me.display_name;
  // Gravatar serves 96px by default; ask for a size that stays sharp on large screens.
  if (me.avatar_URL) profile.picture = me.avatar_URL.replace(/([?&])s=\d+/, '$1s=500');
  if (me.profile_URL) profile.profileUrl = me.profile_URL;
  return profile;
}
