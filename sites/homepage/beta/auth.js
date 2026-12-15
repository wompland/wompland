import * as oauth from '../assets/vendor/oauth4webapi-3.8.9.js';
import { clientId, issuer, redirectUri } from './config.js';

const SCOPE = 'openid profile email groups';
const PENDING_SIGN_IN = 'beta.pendingSignIn';
const client = { client_id: clientId };

/**
 * @typedef {{ token: string, name: string, email: string | undefined, groups: string[] }} SignedInUser
 * The access token stays in memory: callers must never store it.
 */

/** Sends the browser to AuthWomp. It comes back to redirectUri with ?code. */
export async function startSignIn() {
  const as = await discover();
  const codeVerifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  sessionStorage.setItem(PENDING_SIGN_IN, JSON.stringify({ codeVerifier, state }));

  const url = new URL(as.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state,
    code_challenge: await oauth.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
  }).toString();
  location.assign(url);
}

/** @param {URL} url */
export function isSignInCallback(url) {
  return url.searchParams.has('code') || url.searchParams.has('error');
}

/**
 * Trades the code in the callback URL for an access token, then reads who signed in.
 * @param {URL} callbackUrl
 * @returns {Promise<SignedInUser>}
 */
export async function finishSignIn(callbackUrl) {
  const pending = takePendingSignIn();
  const as = await discover();
  const params = oauth.validateAuthResponse(as, client, callbackUrl, pending.state);
  const tokens = await oauth.processAuthorizationCodeResponse(
    as,
    client,
    await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      params,
      redirectUri,
      pending.codeVerifier,
    ),
  );
  const { sub } = oauth.getValidatedIdTokenClaims(tokens);
  const user = await oauth.processUserInfoResponse(
    as,
    client,
    sub,
    await oauth.userInfoRequest(as, client, tokens.access_token),
  );
  return {
    token: tokens.access_token,
    name: user.name ?? user.preferred_username ?? '',
    email: user.email,
    groups: groupsOf(user),
  };
}

/** @param {oauth.UserInfoResponse} user */
function groupsOf(user) {
  return Array.isArray(user.groups) ? user.groups.filter((group) => typeof group === 'string') : [];
}

/** @param {unknown} error */
export function isSignInCancelled(error) {
  return error instanceof oauth.AuthorizationResponseError && error.error === 'access_denied';
}

async function discover() {
  return oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer));
}

/** The verifier and state live only for the trip to AuthWomp and back. */
function takePendingSignIn() {
  const saved = sessionStorage.getItem(PENDING_SIGN_IN);
  sessionStorage.removeItem(PENDING_SIGN_IN);
  if (saved === null) throw new Error('No sign-in was started in this tab.');
  return JSON.parse(saved);
}
