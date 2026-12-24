import type { Context } from 'hono';
import { decodeJwt } from 'jose';
import { z } from 'zod';
import type { User } from '../core/account.ts';
import { isAgent } from '../core/agent.ts';
import type { Client } from '../core/client.ts';
import { allowedScopes, authenticateClient } from '../core/client.ts';
import type { Connection } from '../core/connection.ts';
import { CONNECT_SCOPE, scopesOf } from '../core/connection.ts';
import { OAuthError } from '../core/errors.ts';
import type { Proof } from '../core/client-authentication.ts';
import { verifyPkce } from '../core/pkce.ts';
import { connectAgent, refreshAgent } from './agent-token.ts';
import type { AppDeps } from './app.ts';
import { authorizedUser } from './apps.ts';
import { claimsOf } from './claims.ts';
import { requireConfidential, tokenForApp, tokenForPerson } from './destination-token.ts';
import type { CodeGrant, RedeemedCode, RefreshGrant } from './store/grants.ts';
import { ACCESS_TOKEN_LIFETIME_MS } from './store/grants.ts';

const ID_TOKEN_LIFETIME_SECONDS = 60 * 60;

const tokenFormSchema = z.object({
  grant_type: z.string().optional(),
  code: z.string().optional(),
  redirect_uri: z.string().optional(),
  code_verifier: z.string().optional(),
  refresh_token: z.string().optional(),
  client_id: z.string().optional(),
  client_secret: z.string().optional(),
  client_assertion_type: z.string().optional(),
  client_assertion: z.string().optional(),
  scope: z.string().optional(),
  /** The destination of the token (RFC 8707). A repeated one is refused later, by name. */
  resource: z
    .union([z.string(), z.array(z.string())])
    .default([])
    .transform((value) => (typeof value === 'string' ? [value] : value)),
});
type TokenForm = z.infer<typeof tokenFormSchema>;

/** POST /token: trades a code, a refresh token or an app's own credentials for tokens. */
export async function token(c: Context, deps: AppDeps): Promise<Response> {
  try {
    return await grantTokens(c, deps);
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    deps.metrics.tokenRefused(error.code);
    const status = error.code === 'invalid_client' ? 401 : 400;
    c.header('Cache-Control', 'no-store');
    return c.json({ error: error.code, error_description: error.message }, status);
  }
}

async function grantTokens(c: Context, deps: AppDeps): Promise<Response> {
  const parsed = tokenFormSchema.safeParse(await c.req.parseBody({ all: true }));
  if (!parsed.success) throw new OAuthError('invalid_request', 'The token request is malformed.');
  const form = parsed.data;
  const authorization = c.req.header('authorization');
  switch (form.grant_type) {
    case 'authorization_code':
      return redeemCode(c, deps, await authenticatedClient(deps, authorization, form), form);
    case 'refresh_token':
      return refresh(c, deps, await authenticatedClient(deps, authorization, form), form);
    case 'client_credentials':
      return appToken(c, deps, await authenticatedClient(deps, authorization, form), form);
    default:
      throw new OAuthError(
        'unsupported_grant_type',
        'Only authorization_code, refresh_token and client_credentials are supported.',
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
  const { resource } = grant;
  if (resource !== undefined) {
    const request = { agent: client, user, resources: form.resource };
    return sendTokens(c, await connectAgent(deps, request, { ...grant, resource }));
  }
  // The tokens are stored before anything is awaited, so that the code cannot
  // be used again before there is something to revoke. A public client would
  // need each refresh token replaced on use (RFC 9700), so it gets none.
  const refreshToken =
    client.authentication.kind === 'public' ? undefined : lastingToken(deps, grant);
  const tokens = await tokensFor(deps, { client, user, grant });
  return sendTokens(
    c,
    refreshToken === undefined ? tokens : { ...tokens, refresh_token: refreshToken },
  );
}

/** The refresh token of a new connection, or of the sign-in alone. */
function lastingToken(deps: AppDeps, grant: RedeemedCode): string {
  const { connections, grants } = deps.store;
  return grant.connects ? connections.connect(grant) : grants.createRefreshToken(grant);
}

async function appToken(
  c: Context,
  deps: AppDeps,
  client: Client,
  { resource, scope }: TokenForm,
): Promise<Response> {
  requireConfidential(client);
  return sendTokens(c, await tokenForApp(deps, { client, resources: resource, scope }));
}

/**
 * Lets an app check that a person may still use it, with fresh claims about
 * them, or act for them at the womp that `resource` names. The refresh token of a confidential
 * client stays the same, because it has to prove itself to use it. An agent gets a new one.
 */
async function refresh(
  c: Context,
  deps: AppDeps,
  client: Client,
  form: TokenForm,
): Promise<Response> {
  if (isAgent(client)) {
    const { refresh_token: refreshToken, resource: resources } = form;
    return sendTokens(c, await refreshAgent(deps, client, { refreshToken, resources }));
  }
  if (form.resource.length > 0) requireConfidential(client);
  if (form.refresh_token === undefined) {
    throw new OAuthError('invalid_request', 'refresh_token is required.');
  }
  const connection = deps.store.connections.findByToken(form.refresh_token);
  if (connection !== undefined) {
    return sendTokens(c, await tokenFromConnection(deps, client, connection, form));
  }
  const grant = deps.store.grants.findRefreshToken(form.refresh_token);
  if (grant === undefined || grant.clientId !== client.id) {
    throw new OAuthError('invalid_grant', 'The refresh token is invalid, expired or not yours.');
  }
  const user = authorizedUser(deps, client, grant);
  if (form.resource.length === 0) {
    return sendTokens(c, await tokensFor(deps, { client, user, grant }));
  }
  const request = { client, resources: form.resource, scope: form.scope };
  const { wompScopes } = grant;
  return sendTokens(c, await tokenForPerson(deps, request, { user, wompScopes }));
}

/** A connection is only for calling other womps, so it always needs a `resource`. */
async function tokenFromConnection(
  deps: AppDeps,
  client: Client,
  connection: Connection,
  { resource, scope }: TokenForm,
) {
  if (connection.clientId !== client.id || !client.mayConnect) {
    throw new OAuthError('invalid_grant', 'The refresh token is not yours, or no longer allowed.');
  }
  const user = authorizedUser(deps, client, connection);
  const wompScopes = scopesOf(connection, client);
  const request = { client, resources: resource, scope };
  const token = await tokenForPerson(deps, request, { user, wompScopes });
  deps.store.connections.recordUse(connection);
  return token;
}

interface SignInGrant {
  client: Client;
  user: User;
  /** The nonce, and whether it connects the app, are only there when a code is redeemed. */
  grant: RefreshGrant & Partial<Pick<CodeGrant, 'nonce' | 'connects'>>;
}

/** Stores the access token before it awaits anything. */
async function tokensFor(deps: AppDeps, { client, user, grant }: SignInGrant) {
  const accessToken = deps.store.grants.createAccessToken(grant);
  const now = Math.floor(deps.now() / 1000);
  const idToken = await deps.signingKeys.signIdToken({
    ...claimsOf(deps.store, user, grant.scopes),
    iss: deps.issuer,
    aud: client.id,
    iat: now,
    exp: now + ID_TOKEN_LIFETIME_SECONDS,
    auth_time: grant.authTime,
    ...(grant.nonce === undefined ? {} : { nonce: grant.nonce }),
  });
  deps.metrics.tokenIssued(client.id);
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_LIFETIME_MS / 1000,
    id_token: idToken,
    scope: [
      ...grant.scopes,
      ...(grant.connects === true ? [CONNECT_SCOPE] : []),
      ...allowedScopes(client, grant.wompScopes),
    ].join(' '),
  };
}

function sendTokens(c: Context, tokens: Record<string, string | number>): Response {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  return c.json(tokens);
}

/** The app that sent the request, once it has proved that it is that app. */
async function authenticatedClient(
  deps: AppDeps,
  authorization: string | undefined,
  form: TokenForm,
): Promise<Client> {
  const { clientId, proof } = claimedClient(authorization, form);
  const client = clientId === undefined ? undefined : deps.store.clients.find(clientId);
  if (client === undefined) throw new OAuthError('invalid_client', 'Unknown client.');
  await authenticateClient(client, proof, { issuer: deps.issuer, now: deps.now() });
  return client;
}

const JWT_ASSERTION = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

/** Which app the request says it is from, and its proof: Basic, a secret or assertion, or none. */
function claimedClient(
  authorization: string | undefined,
  form: TokenForm,
): { clientId: string | undefined; proof: Proof } {
  const basic = basicCredentials(authorization);
  const proofs: Proof[] = [];
  if (basic !== undefined) proofs.push({ kind: 'secret', secret: basic.secret });
  if (form.client_secret !== undefined) proofs.push({ kind: 'secret', secret: form.client_secret });
  if (form.client_assertion !== undefined) {
    if (form.client_assertion_type !== JWT_ASSERTION) {
      throw new OAuthError('invalid_request', `client_assertion_type has to be ${JWT_ASSERTION}.`);
    }
    proofs.push({ kind: 'assertion', assertion: form.client_assertion });
  }
  const [proof = { kind: 'none' }, second] = proofs;
  if (second !== undefined) {
    throw new OAuthError('invalid_request', 'Use one client authentication method.');
  }
  if (basic !== undefined && form.client_id !== undefined && form.client_id !== basic.clientId) {
    throw new OAuthError('invalid_request', 'client_id does not match the Basic credentials.');
  }
  return { clientId: basic?.clientId ?? form.client_id ?? subjectOf(proof), proof };
}

/** `client_id` may be left out beside an assertion, which names the app too (RFC 7521, 4.2). */
function subjectOf(proof: Proof): string | undefined {
  if (proof.kind !== 'assertion') return undefined;
  try {
    const { sub } = decodeJwt(proof.assertion) as { sub?: unknown };
    return typeof sub === 'string' ? sub : undefined;
  } catch {
    return undefined;
  }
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
