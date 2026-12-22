import type { WompScope } from '@wompland/domain';
import type { Scope } from './claims.ts';
import { SCOPES } from './claims.ts';
import type { Client } from './client.ts';
import { allowedScopes, isRegisteredRedirect } from './client.ts';
import { startsConnection } from './connection.ts';
import { personScopesIn } from './destinations.ts';
import { OAuthError } from './errors.ts';

export interface AuthorizationRequest {
  client: Client;
  redirectUri: string;
  /** Always includes 'openid'. */
  scopes: Scope[];
  /**
   * What the app asks to do at other womps for this person. A sign-in keeps scopes that the
   * app may not have, because /token checks that each time and an admin may allow them
   * later. A connection has only those it may have, because its page names no others.
   */
  wompScopes: WompScope[];
  /** Asks for a connection, which the person has to agree to first. */
  connects: boolean;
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
];
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Validates an authorization request. `client` is the registered client named
 * by `client_id`, if there is one. Errors before the redirect URI is trusted
 * are not redirectable; every later error is.
 */
export function parseAuthorizationRequest(
  params: URLSearchParams,
  client: Client | undefined,
): AuthorizationRequest {
  const trusted = trustRedirect(params, client);
  const fail = (
    code: 'invalid_request' | 'invalid_scope' | 'invalid_target' | 'unsupported_response_type',
    message: string,
  ) => new OAuthError(code, message, true);

  const repeated = SINGLE_VALUE_PARAMS.find((name) => params.getAll(name).length > 1);
  if (repeated !== undefined) throw fail('invalid_request', `${repeated} appears more than once.`);
  if (params.get('response_type') !== 'code') {
    throw fail('unsupported_response_type', 'Only response_type=code is supported.');
  }
  if (params.has('resource')) {
    throw fail('invalid_target', 'Name the destination at the token endpoint instead.');
  }
  const scopes = parseScopes(params.get('scope'));
  if (!scopes.includes('openid')) throw fail('invalid_scope', 'The openid scope is required.');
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

  const silent = prompts.includes('none');
  const requested = params.get('scope') ?? '';
  const asked = personScopesIn(requested);
  const allowed = allowedScopes(trusted.client, asked);
  const connects = startsConnection(requested, trusted.client, allowed);
  const request: AuthorizationRequest = {
    ...trusted,
    scopes,
    wompScopes: connects ? allowed : asked,
    connects,
    codeChallenge,
    silent,
  };
  const state = params.get('state');
  const nonce = params.get('nonce');
  if (state !== null) request.state = state;
  if (nonce !== null) request.nonce = nonce;
  return request;
}

function trustRedirect(
  params: URLSearchParams,
  client: Client | undefined,
): { client: Client; redirectUri: string } {
  if (client === undefined || params.getAll('client_id').length !== 1) {
    throw new OAuthError('invalid_request', 'Unknown client.');
  }
  const redirectUris = params.getAll('redirect_uri');
  const redirectUri = redirectUris[0];
  if (
    redirectUris.length !== 1 ||
    redirectUri === undefined ||
    !isRegisteredRedirect(client, redirectUri)
  ) {
    throw new OAuthError('invalid_request', 'The redirect_uri is not registered for this client.');
  }
  return { client, redirectUri };
}

/** The known scopes requested, in a fixed order. Unknown scopes are ignored, as OAuth allows. */
function parseScopes(scope: string | null): Scope[] {
  const requested = new Set((scope ?? '').split(' '));
  return SCOPES.filter((known) => requested.has(known));
}
