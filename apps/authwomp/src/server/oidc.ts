import type { Context } from 'hono';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { mayUse } from '../core/access.ts';
import type { User } from '../core/account.ts';
import type { AuthorizationRequest } from '../core/authorize.ts';
import { parseAuthorizationRequest } from '../core/authorize.ts';
import type { Scope } from '../core/claims.ts';
import { claimsFor, SCOPES } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import { authenticateClient } from '../core/client.ts';
import { OAuthError } from '../core/errors.ts';
import { verifyPkce } from '../core/pkce.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import { appsFor } from './apps.ts';
import type { CurrentSession, Sessions } from './session.ts';
import type { RefreshGrant, TokenGrant } from './store/grants.ts';
import { ACCESS_TOKEN_LIFETIME_MS } from './store/grants.ts';

const ID_TOKEN_LIFETIME_SECONDS = 60 * 60;

export function oidcRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();
  // Single-page clients call these from their own origin.
  for (const path of ['/.well-known/*', '/jwks', '/token', '/userinfo', '/apps']) {
    routes.use(path, cors());
  }

  routes.get('/.well-known/openid-configuration', (c) => c.json(discovery(deps.issuer)));
  routes.get('/jwks', (c) => c.json(deps.signingKey.jwks()));
  routes.get('/authorize', (c) => authorize(c, deps, sessions));
  routes.post('/token', (c) => tokenResponse(c, deps));
  routes.on(['GET', 'POST'], '/userinfo', (c) => userinfo(c, deps));
  routes.get('/apps', (c) => appMenu(c, deps));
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
    grant_types_supported: ['authorization_code', 'refresh_token'],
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

// Authorize

function authorize(c: Context, deps: AppDeps, sessions: Sessions): Response | Promise<Response> {
  const url = new URL(c.req.url);
  const params = url.searchParams;
  let request: AuthorizationRequest;
  try {
    request = parseAuthorizationRequest(
      params,
      deps.store.clients.find(params.get('client_id') ?? ''),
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
  if (!userMayUse(deps, session.user, request.client)) {
    const message = `This account may not use ${request.client.name}.`;
    return c.redirect(redirectWithError(params, new OAuthError('access_denied', message, true)));
  }
  return c.redirect(issueCode(deps, request, session));
}

function userMayUse(deps: AppDeps, user: User, client: Client): boolean {
  return mayUse(user, deps.store.groups.idsOf(user.id), client.access);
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
  const code = deps.store.grants.createCode(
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
  refresh_token: z.string().optional(),
  client_id: z.string().optional(),
  client_secret: z.string().optional(),
});
type TokenForm = z.infer<typeof tokenFormSchema>;

async function token(c: Context, deps: AppDeps): Promise<Response> {
  const parsed = tokenFormSchema.safeParse(await c.req.parseBody());
  if (!parsed.success) throw new OAuthError('invalid_request', 'The token request is malformed.');
  const form = parsed.data;
  const authorization = c.req.header('authorization');
  switch (form.grant_type) {
    case 'authorization_code':
      return redeemCode(c, deps, authenticatedClient(deps, authorization, form), form);
    case 'refresh_token':
      return refresh(c, deps, authenticatedClient(deps, authorization, form), form);
    default:
      throw new OAuthError(
        'unsupported_grant_type',
        'Only authorization_code and refresh_token are supported.',
      );
  }
}

async function redeemCode(
  c: Context,
  deps: AppDeps,
  client: Client,
  form: TokenForm,
): Promise<Response> {
  if (form.code === undefined) throw new OAuthError('invalid_request', 'code is required.');
  const grant = deps.store.grants.redeemCode(form.code);
  if (
    grant === undefined ||
    grant.clientId !== client.id ||
    grant.redirectUri !== form.redirect_uri ||
    !verifyPkce(form.code_verifier, grant.codeChallenge)
  ) {
    throw new OAuthError('invalid_grant', 'The code is invalid, expired, used or not yours.');
  }
  const user = authorizedUser(deps, client, grant);
  // The tokens are stored before anything is awaited, so that the code cannot
  // be used again before there is something to revoke. A public client would
  // need each refresh token replaced on use (RFC 9700), so it gets none.
  const accessToken = deps.store.grants.createAccessToken(grant);
  const refreshToken =
    client.secretHash === null ? undefined : deps.store.grants.createRefreshToken(grant);
  const tokens = await tokensFor(deps, client, user, grant, accessToken, grant.nonce);
  return sendTokens(
    c,
    refreshToken === undefined ? tokens : { ...tokens, refresh_token: refreshToken },
  );
}

/**
 * Lets an app check that a person may still use it, with fresh claims about
 * them. The refresh token stays the same: only a confidential client has one,
 * and it has to prove itself to use it.
 */
async function refresh(
  c: Context,
  deps: AppDeps,
  client: Client,
  form: TokenForm,
): Promise<Response> {
  if (form.refresh_token === undefined) {
    throw new OAuthError('invalid_request', 'refresh_token is required.');
  }
  const grant = deps.store.grants.findRefreshToken(form.refresh_token);
  if (grant === undefined || grant.clientId !== client.id) {
    throw new OAuthError('invalid_grant', 'The refresh token is invalid, expired or not yours.');
  }
  const user = authorizedUser(deps, client, grant);
  const accessToken = deps.store.grants.createAccessToken(grant);
  return sendTokens(c, await tokensFor(deps, client, user, grant, accessToken, undefined));
}

/** The person a grant is for, if they may still use the app. */
function authorizedUser(deps: AppDeps, client: Client, grant: RefreshGrant): User {
  const user = deps.store.accounts.get(grant.userId);
  if (!userMayUse(deps, user, client)) {
    throw new OAuthError('invalid_grant', `This account may not use ${client.name}.`);
  }
  return user;
}

async function tokensFor(
  deps: AppDeps,
  client: Client,
  user: User,
  grant: RefreshGrant,
  accessToken: string,
  nonce: string | undefined,
) {
  const now = Math.floor(deps.now() / 1000);
  const idToken = await deps.signingKey.sign({
    ...claimsOf(deps, user, grant.scopes),
    iss: deps.issuer,
    aud: client.id,
    iat: now,
    exp: now + ID_TOKEN_LIFETIME_SECONDS,
    auth_time: grant.authTime,
    ...(nonce === undefined ? {} : { nonce }),
  });
  deps.metrics.tokenIssued(client.id);
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_LIFETIME_MS / 1000,
    id_token: idToken,
    scope: grant.scopes.join(' '),
  };
}

function sendTokens(c: Context, tokens: Record<string, string | number>): Response {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  return c.json(tokens);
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
  const client = clientId === undefined ? undefined : deps.store.clients.find(clientId);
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

// Userinfo and the app menu

function userinfo(c: Context, deps: AppDeps): Response {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  c.header('Cache-Control', 'no-store');
  return c.json(claimsOf(deps, bearer.user, bearer.grant.scopes));
}

/** The person's account, then the apps they may use, so that every app can show the same menu. */
function appMenu(c: Context, deps: AppDeps): Response {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  const { user, grant } = bearer;
  const picture = grant.scopes.includes('profile') ? user.picture : undefined;
  c.header('Cache-Control', 'no-store');
  return c.json({
    apps: [
      {
        name: 'Account',
        url: `${deps.issuer}/account`,
        logo: picture ?? `${deps.issuer}/mark.svg`,
      },
      ...appsFor(deps.store, user),
    ],
  });
}

/** The person an access token stands for, or undefined when it is no good or they lost the app. */
function bearerOf(c: Context, deps: AppDeps): { user: User; grant: TokenGrant } | undefined {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
  const grant = match?.[1] === undefined ? undefined : deps.store.grants.findAccessToken(match[1]);
  if (grant === undefined) return undefined;
  const user = deps.store.accounts.get(grant.userId);
  return userMayUse(deps, user, deps.store.clients.get(grant.clientId))
    ? { user, grant }
    : undefined;
}

function invalidToken(c: Context): Response {
  c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
  return c.json({ error: 'invalid_token', error_description: 'The access token is invalid.' }, 401);
}

function claimsOf(deps: AppDeps, user: User, scopes: Scope[]) {
  return claimsFor(user, deps.store.accounts.listIdentities(user.id), scopes);
}
