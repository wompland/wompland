import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { SCOPES } from '../core/claims.ts';
import { CONNECT_SCOPE } from '../core/connection.ts';
import { WOMP_SCOPES } from '../core/destinations.ts';
import type { AppDeps } from './app.ts';
import { answerConnectPage, authorize } from './authorize.ts';
import { appMenu, userinfo } from './bearer.ts';
import { sendTemplateEmail, sendTemplateEmailTo } from './send-email.ts';
import type { Sessions } from './session.ts';
import { token } from './token.ts';

export function oidcRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();
  // Single-page clients call these from their own origin.
  for (const path of ['/.well-known/*', '/jwks', '/token', '/userinfo', '/apps']) {
    routes.use(path, cors());
  }
  // A page that is told to wait reads how long from Retry-After.
  routes.use('/email/*', cors({ exposeHeaders: ['Retry-After'] }));

  // MCP clients may ask for the second, which is for servers that sign nobody in (RFC 8414).
  for (const name of ['openid-configuration', 'oauth-authorization-server']) {
    routes.get(`/.well-known/${name}`, (c) => c.json(discovery(deps.issuer)));
  }
  routes.get('/jwks', (c) => c.json(deps.signingKeys.jwks()));
  routes.get('/authorize', (c) => authorize(c, deps, sessions));
  routes.post('/authorize', csrf({ origin: new URL(deps.issuer).origin }), (c) =>
    answerConnectPage(c, deps, sessions),
  );
  routes.post('/token', (c) => token(c, deps));
  routes.on(['GET', 'POST'], '/userinfo', (c) => userinfo(c, deps));
  routes.get('/apps', (c) => appMenu(c, deps));
  routes.post('/email/:key', (c) => sendTemplateEmail(c, deps));
  routes.post('/people/:id/email/:key', (c) => sendTemplateEmailTo(c, deps));
  return routes;
}

function discovery(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    userinfo_endpoint: `${issuer}/userinfo`,
    end_session_endpoint: `${issuer}/end-session`,
    jwks_uri: `${issuer}/jwks`,
    // Not part of OpenID Connect: the apps a person may use, for a menu.
    wompland_apps_endpoint: `${issuer}/apps`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
    subject_types_supported: ['public'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    // An agent names itself by the address of its document.
    client_id_metadata_document_supported: true,
    // Only none changes anything. login, consent and select_account are accepted and ignored.
    prompt_values_supported: ['none'],
    scopes_supported: [...SCOPES, CONNECT_SCOPE, ...WOMP_SCOPES],
    token_endpoint_auth_methods_supported: [
      'client_secret_basic',
      'client_secret_post',
      'private_key_jwt',
      'none',
    ],
    token_endpoint_auth_signing_alg_values_supported: ['ES256'],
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
      'groups',
    ],
  };
}
