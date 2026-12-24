import type { WompScope } from '@wompland/domain';
import type { Scope } from './claims.ts';
import { SCOPES } from './claims.ts';
import type { McpServer } from './agent.ts';
import { isAgent, isAgentAddress, isAgentRedirect, mcpServerAt } from './agent.ts';
import type { Client } from './client.ts';
import { allowedScopes, isRegisteredRedirect } from './client.ts';
import { startsConnection } from './connection.ts';
import { meaningOf, personScopesIn } from './destinations.ts';
import { OAuthError } from './errors.ts';
import type { UserId } from './ids.ts';

export interface AuthorizationRequest {
  client: Client;
  redirectUri: string;
  /** Always includes 'openid', but for an agent, which signs nobody in and has none. */
  scopes: Scope[];
  /**
   * What the app asks to do at other womps for this person. A sign-in keeps scopes that the
   * app may not have, because /token checks that each time and an admin may allow them
   * later. A connection has only those it may have, because its page names no others.
   */
  wompScopes: WompScope[];
  /** Asks for a connection. The person has to agree first, unless the app is part of WompLand. */
  connects: boolean;
  /**
   * The account id that a womp wants a connection of, from `login_hint`. A new connection replaces
   * the person's earlier one, so nobody else who is signed in may get one instead.
   */
  connectsOnly?: UserId;
  /** The MCP server that an agent asks for. Always there for an agent, and never for a womp. */
  mcp?: McpServer;
  state?: string;
  nonce?: string;
  /** S256 only. */
  codeChallenge: string;
  /** `prompt=none`: answer with a code or an error, never with a page. */
  silent: boolean;
}

const SINGLE_VALUE_PARAMS = [
  'client_id',
  'redirect_uri',
  'response_type',
  'scope',
  'state',
  'nonce',
  'code_challenge',
  'code_challenge_method',
  'prompt',
  'login_hint',
];
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Validates an authorization request. `client` is the registered client named
 * by `client_id`, if there is one, and `clients` are all of them. Errors before the redirect URI is trusted
 * are not redirectable; every later error is.
 */
export function parseAuthorizationRequest(
  params: URLSearchParams,
  client: Client | undefined,
  clients: Client[] = [],
): AuthorizationRequest {
  const trusted = trustRedirect(params, client);
  const repeated = SINGLE_VALUE_PARAMS.find((name) => params.getAll(name).length > 1);
  if (repeated !== undefined) throw fail('invalid_request', `${repeated} appears more than once.`);
  if (params.get('response_type') !== 'code') {
    throw fail('unsupported_response_type', 'Only response_type=code is supported.');
  }
  const asked = isAgent(trusted.client)
    ? askedByAgent(params, trusted.client, clients)
    : askedByWomp(params, trusted.client);
  if (params.get('code_challenge_method') !== 'S256') {
    throw fail('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
  }
  const codeChallenge = params.get('code_challenge') ?? '';
  if (!S256_CHALLENGE.test(codeChallenge)) {
    throw fail('invalid_request', 'code_challenge must be a base64url SHA-256 hash.');
  }

  const prompts = (params.get('prompt') ?? '').split(' ').filter((value) => value !== '');
  // OpenID Connect Core 3.1.2.1: none may not be combined with another value.
  if (prompts.includes('none') && prompts.length > 1) {
    throw fail('invalid_request', 'prompt=none cannot be combined with other values.');
  }

  const request: AuthorizationRequest = {
    ...trusted,
    ...asked,
    codeChallenge,
    silent: prompts.includes('none'),
  };
  const state = params.get('state');
  const nonce = params.get('nonce');
  if (state !== null) request.state = state;
  if (nonce !== null) request.nonce = nonce;
  return request;
}

type Asked = Pick<
  AuthorizationRequest,
  'scopes' | 'wompScopes' | 'connects' | 'connectsOnly' | 'mcp'
>;

function askedByWomp(params: URLSearchParams, client: Client): Asked {
  if (params.has('resource')) {
    throw fail('invalid_target', 'Name the destination at the token endpoint instead.');
  }
  const scopes = parseScopes(params.get('scope'));
  if (!scopes.includes('openid')) throw fail('invalid_scope', 'The openid scope is required.');
  const requested = params.get('scope') ?? '';
  const asked = personScopesIn(requested);
  const allowed = allowedScopes(client, asked);
  const connects = startsConnection(requested, client, allowed);
  if (!connects) return { scopes, wompScopes: asked, connects };
  const person = params.get('login_hint');
  return {
    scopes,
    wompScopes: allowed,
    connects,
    ...(person === null ? {} : { connectsOnly: person as UserId }),
  };
}

/** An agent names one MCP server (RFC 8707), and gets nothing for any other womp. */
function askedByAgent(params: URLSearchParams, agent: Client, clients: Client[]): Asked {
  const [address, second] = params.getAll('resource');
  const mcp = address === undefined ? undefined : mcpServerAt(address, clients);
  if (mcp === undefined || second !== undefined) {
    throw fail('invalid_target', 'Name the MCP server of one womp as the resource.');
  }
  const wompScopes = allowedScopes(agent, personScopesIn(params.get('scope') ?? '')).filter(
    (scope) => meaningOf(scope).destination === mcp.destination,
  );
  if (wompScopes.length === 0) {
    throw fail('invalid_scope', `An admin has not allowed ${agent.name} any of this.`);
  }
  return { scopes: [], wompScopes, connects: true, mcp };
}

function fail(
  code: 'invalid_request' | 'invalid_scope' | 'invalid_target' | 'unsupported_response_type',
  message: string,
): OAuthError {
  return new OAuthError(code, message, true);
}

function trustRedirect(
  params: URLSearchParams,
  client: Client | undefined,
): { client: Client; redirectUri: string } {
  if (client === undefined || params.getAll('client_id').length !== 1) {
    throw new OAuthError('invalid_request', unknownClient(params.get('client_id') ?? ''));
  }
  const redirectUris = params.getAll('redirect_uri');
  const redirectUri = redirectUris[0];
  if (
    redirectUris.length !== 1 ||
    redirectUri === undefined ||
    !isTrustedRedirect(client, redirectUri)
  ) {
    throw new OAuthError('invalid_request', 'The redirect_uri is not registered for this client.');
  }
  return { client, redirectUri };
}

function isTrustedRedirect(client: Client, redirectUri: string): boolean {
  return isAgent(client)
    ? isAgentRedirect(client, redirectUri)
    : isRegisteredRedirect(client, redirectUri);
}

/**
 * An agent says who it is by an address, which an admin needs to add it. Anything else is left
 * out, because whoever made the link chose it.
 */
function unknownClient(id: string): string {
  if (!isAgentAddress(id)) return 'Unknown client.';
  return `This app has not been added here. An admin can add it as an agent, by this address: ${id}`;
}

/** The known scopes requested, in a fixed order. Unknown scopes are ignored, as OAuth allows. */
function parseScopes(scope: string | null): Scope[] {
  const requested = new Set((scope ?? '').split(' '));
  return SCOPES.filter((known) => requested.has(known));
}
