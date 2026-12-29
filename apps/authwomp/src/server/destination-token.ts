import type { WompScope } from '@wompland/domain';
import type { User } from '../core/account.ts';
import type { Client, ClientApi } from '../core/client.ts';
import type { TokenDestination } from '../core/destinations.ts';
import { allowedScopes } from '../core/client.ts';
import { scopesForToken } from '../core/destinations.ts';
import { OAuthError } from '../core/errors.ts';
import { randomToken } from '../core/ids.ts';
import type { AppDeps } from './app.ts';
import { userMayUse } from './apps.ts';

/** Womps check these themselves, so this is also how long one works after its grant is revoked. */
export const DESTINATION_TOKEN_LIFETIME_SECONDS = 5 * 60;

export interface DestinationTokenRequest {
  client: Client;
  /** Every `resource` in the request. Only one is allowed (RFC 8707). */
  resources: string[];
  scope: string | undefined;
}

/** A person who lets an app act for them, and what their sign-in or connection asked for. */
export interface Consent {
  user: User;
  wompScopes: WompScope[];
}

/** Answers with a token that lets an app act for a person at one destination. */
export function tokenForPerson(
  deps: AppDeps,
  request: DestinationTokenRequest,
  { user, wompScopes }: Consent,
) {
  const { client } = request;
  const destination = destinationOf(deps, request);
  if (!userMayUse(deps, user, destination.client)) {
    throw new OAuthError('invalid_target', `This account may not use ${destination.client.name}.`);
  }
  const scopes = scopesForToken({
    destination: destination.api.destination,
    kind: 'person',
    requested: request.scope,
    allowed: allowedScopes(client, wompScopes),
  });
  return issueToken(deps, { client, ...tokenAt(destination.api), subject: user.id, scopes });
}

/** Answers with a token that names only the app, for client credentials. It can also be for AuthWomp. */
export function tokenForApp(deps: AppDeps, request: DestinationTokenRequest) {
  const { client } = request;
  if (request.scope === undefined) throw new OAuthError('invalid_scope', 'scope is required.');
  const api = isForAuthWomp(deps, request) ? ownApi(deps) : destinationOf(deps, request).api;
  const scopes = scopesForToken({
    destination: api.destination,
    kind: 'app',
    requested: request.scope,
    allowed: client.mayAskFor,
  });
  return issueToken(deps, { client, ...tokenAt(api), subject: client.id, scopes });
}

/** A public client cannot prove who it is, so it gets no token for another womp. */
export function requireConfidential(client: Client): void {
  if (client.authentication.kind === 'public') {
    throw new OAuthError('unauthorized_client', 'Only a confidential app can call other womps.');
  }
}

/** Where a token works, and the address that it names. */
interface TokenApi {
  destination: TokenDestination;
  address: string;
}

const ownApi = ({ issuer }: AppDeps): TokenApi => ({ destination: 'authwomp', address: issuer });

const isForAuthWomp = ({ issuer }: AppDeps, { resources }: DestinationTokenRequest) =>
  resources.length === 1 && resources[0] === issuer;

function destinationOf(
  deps: AppDeps,
  { resources }: DestinationTokenRequest,
): { client: Client; api: ClientApi } {
  const [address] = resources;
  if (address === undefined || resources.length > 1) {
    throw new OAuthError('invalid_target', 'Name exactly one resource.');
  }
  const client = deps.store.clients.findByApiAddress(address);
  if (client?.api === undefined) throw new OAuthError('invalid_target', 'Unknown resource.');
  return { client, api: client.api };
}

function tokenAt({ destination, address }: TokenApi) {
  return { destination, audience: address, lifetimeSeconds: DESTINATION_TOKEN_LIFETIME_SECONDS };
}

export interface NewToken {
  client: Client;
  destination: TokenDestination;
  /** The one address where it works. */
  audience: string;
  /** The person, or the app itself: a token whose `sub` is its `client_id` is an app's own (RFC 9068). */
  subject: string;
  scopes: string[];
  lifetimeSeconds: number;
}

export async function issueToken(deps: AppDeps, token: NewToken) {
  const { client, destination, lifetimeSeconds } = token;
  const now = Math.floor(deps.now() / 1000);
  const scope = token.scopes.join(' ');
  const accessToken = await deps.signingKeys.signAccessToken({
    iss: deps.issuer,
    aud: token.audience,
    client_id: client.id,
    sub: token.subject,
    scope,
    iat: now,
    exp: now + lifetimeSeconds,
    jti: randomToken(16),
  });
  deps.metrics.destinationTokenIssued(client, destination);
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: lifetimeSeconds,
    scope,
  };
}
