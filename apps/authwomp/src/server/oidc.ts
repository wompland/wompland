import type { Context } from 'hono';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import type { AuthorizationRequest } from '../core/authorize.ts';
import { parseAuthorizationRequest } from '../core/authorize.ts';
import type { Scope } from '../core/claims.ts';
import { claimsFor, SCOPES } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import { authenticateClient } from '../core/client.ts';
import { OAuthError } from '../core/errors.ts';
import type { UserId } from '../core/ids.ts';
import { verifyPkce } from '../core/pkce.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import type { CurrentSession, Sessions } from './session.ts';
import { ACCESS_TOKEN_LIFETIME_MS } from './store.ts';

const ID_TOKEN_LIFETIME_SECONDS = 60 * 60;

export function oidcRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();
  // Single-page clients call these from their own origin.
  for (const path of ['/.well-known/*', '/jwks', '/token', '/userinfo']) routes.use(path, cors());

  routes.get('/.well-known/openid-configuration', (c) => c.json(discovery(deps.issuer)));
  routes.get('/jwks', (c) => c.json(deps.signingKey.jwks()));
  routes.get('/authorize', (c) => authorize(c, deps, sessions));
  routes.post('/token', (c) => tokenResponse(c, deps));
  routes.on(['GET', 'POST'], '/userinfo', (c) => userinfo(c, deps));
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
      'picture',
      'profile',
      'email',
      'email_verified',
    ],
  };
}

// Authorize

function authorize(c: Context, deps: AppDeps, sessions: Sessions): Response | Promise<Response> {
  const url = new URL(c.req.url);
  const params = url.searchParams;
  let request: AuthorizationRequest;
  try {
    request = parseAuthorizationRequest(
      params,
      deps.store.findClient(params.get('client_id') ?? ''),
    );
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    if (!error.redirectable) {
      return c.html(
        messagePage({ title: 'This sign-in link is not valid', message: error.message }),
        400,
      );
    }
    return c.redirect(redirectWithError(params, error));
  }
  const session = sessions.current(c);
  if (session === undefined) {
    return c.redirect(`/login?return_to=${encodeURIComponent(url.pathname + url.search)}`);
  }
  return c.redirect(issueCode(deps, request, session));
}

/** Only called for a redirectable error, whose redirect_uri is registered. */
function redirectWithError(params: URLSearchParams, error: OAuthError): string {
  return withParams(params.get('redirect_uri') ?? '', {
    error: error.code,
    error_description: error.message,
    state: params.get('state') ?? undefined,
  });
}

function issueCode(deps: AppDeps, request: AuthorizationRequest, session: CurrentSession): string {
  const grant = {
    clientId: request.client.id,
    userId: session.user.id,
    redirectUri: request.redirectUri,
    scopes: request.scopes,
    codeChallenge: request.codeChallenge,
    authTime: session.authTime,
  };
  const code = deps.store.createCode(
    request.nonce === undefined ? grant : { ...grant, nonce: request.nonce },
  );
  return withParams(request.redirectUri, { code, state: request.state });
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return url.toString();
}

// Token

const tokenFormSchema = z.object({
  grant_type: z.string().optional(),
  code: z.string().optional(),
  redirect_uri: z.string().optional(),
  code_verifier: z.string().optional(),
  client_id: z.string().optional(),
  client_secret: z.string().optional(),
});
type TokenForm = z.infer<typeof tokenFormSchema>;

async function token(c: Context, deps: AppDeps): Promise<Response> {
  const parsed = tokenFormSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) throw new OAuthError('invalid_request', 'The token request is malformed.');
  const form = parsed.data;
  if (form.grant_type !== 'authorization_code') {
    throw new OAuthError('unsupported_grant_type', 'Only authorization_code is supported.');
  }
  const client = authenticatedClient(deps, c.req.header('authorization'), form);
  if (form.code === undefined) throw new OAuthError('invalid_request', 'code is required.');
  const grant = deps.store.takeCode(form.code);
  if (
    grant === undefined ||
    grant.clientId !== client.id ||
    grant.redirectUri !== form.redirect_uri ||
    !verifyPkce(form.code_verifier, grant.codeChallenge)
  ) {
    throw new OAuthError('invalid_grant', 'The code is invalid, expired, used or not yours.');
  }
  const now = Math.floor(deps.now() / 1000);
  const idToken = await deps.signingKey.sign({
    ...claimsOf(deps, grant.userId, grant.scopes),
    iss: deps.issuer,
    aud: client.id,
    iat: now,
    exp: now + ID_TOKEN_LIFETIME_SECONDS,
    auth_time: grant.authTime,
    ...(grant.nonce === undefined ? {} : { nonce: grant.nonce }),
  });
  const accessToken = deps.store.createAccessToken(
    { clientId: client.id, userId: grant.userId, scopes: grant.scopes },
    form.code,
  );
  deps.metrics.tokenIssued(client.id);
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  return c.json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_LIFETIME_MS / 1000,
    id_token: idToken,
    scope: grant.scopes.join(' '),
  });
}

/** Authenticates the client by HTTP Basic, by client_secret in the form, or as a public client. */
function authenticatedClient(
  deps: AppDeps,
  authorization: string | undefined,
  form: TokenForm,
): Client {
  const basic = basicCredentials(authorization);
  if (basic !== undefined && form.client_secret !== undefined) {
    throw new OAuthError('invalid_request', 'Use one client authentication method.');
  }
  if (basic !== undefined && form.client_id !== undefined && form.client_id !== basic.clientId) {
    throw new OAuthError('invalid_request', 'client_id does not match the Basic credentials.');
  }
  const clientId = basic?.clientId ?? form.client_id;
  const client = clientId === undefined ? undefined : deps.store.findClient(clientId);
  if (client === undefined) throw new OAuthError('invalid_client', 'Unknown client.');
  authenticateClient(client, basic?.secret ?? form.client_secret);
  return client;
}

function basicCredentials(
  authorization: string | undefined,
): { clientId: string; secret: string } | undefined {
  const match = /^Basic\s+(\S+)$/i.exec(authorization ?? '');
  if (match?.[1] === undefined) return undefined;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) throw new OAuthError('invalid_client', 'Malformed Basic credentials.');
  return {
    clientId: formDecode(decoded.slice(0, colon)),
    secret: formDecode(decoded.slice(colon + 1)),
  };
}

/** RFC 6749 2.3.1: both parts of Basic credentials are form-urlencoded before they are joined. */
function formDecode(part: string): string {
  try {
    return decodeURIComponent(part.replaceAll('+', ' '));
  } catch {
    throw new OAuthError('invalid_client', 'Malformed Basic credentials.');
  }
}

async function tokenResponse(c: Context, deps: AppDeps): Promise<Response> {
  try {
    return await token(c, deps);
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    deps.metrics.tokenRefused(error.code);
    const status = error.code === 'invalid_client' ? 401 : 400;
    c.header('Cache-Control', 'no-store');
    return c.json({ error: error.code, error_description: error.message }, status);
  }
}

// Userinfo

function userinfo(c: Context, deps: AppDeps): Response {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
  const grant = match?.[1] === undefined ? undefined : deps.store.findAccessToken(match[1]);
  if (grant === undefined) {
    c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
    return c.json(
      { error: 'invalid_token', error_description: 'The access token is invalid.' },
      401,
    );
  }
  c.header('Cache-Control', 'no-store');
  return c.json(claimsOf(deps, grant.userId, grant.scopes));
}

function claimsOf(deps: AppDeps, userId: UserId, scopes: Scope[]) {
  return claimsFor(deps.store.getUser(userId), deps.store.listIdentities(userId), scopes);
}
