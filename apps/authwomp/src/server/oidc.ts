import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { SCOPES } from '../core/claims.ts';
import type { AppDeps } from './app.ts';

export function oidcRoutes(deps: AppDeps): Hono {
  const routes = new Hono();
  // Single-page clients call these from their own origin.
  routes.use('/.well-known/*', cors());
  routes.use('/jwks', cors());

  routes.get('/.well-known/openid-configuration', (c) => c.json(discovery(deps.issuer)));
  routes.get('/jwks', (c) => c.json(deps.signingKey.jwks()));
  return routes;
}

function discovery(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    userinfo_endpoint: `${issuer}/userinfo`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    subject_types_supported: ['public'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: SCOPES,
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    id_token_signing_alg_values_supported: ['RS256'],
    claims_supported: [
      'sub',
      'iss',
      'aud',
      'exp',
      'iat',
      'auth_time',
      'nonce',
      'name',
      'preferred_username',
      'picture',
      'profile',
      'email',
      'email_verified',
    ],
  };
}
