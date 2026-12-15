import * as oauth from '../assets/vendor/oauth4webapi-3.8.9.js';
import { clientId, issuer, redirectUri } from './config.js';

const SCOPE = 'openid profile email groups';
const PENDING_SIGN_IN = 'beta.pendingSignIn';
const client = { client_id: clientId };

/**
 * @typedef {{ token: string, name: string, email: string | undefined, groups: string[] }} SignedInUser
 * The access token stays in memory: callers must never store it.
 */

/**
 * The secrets of one trip to AuthWomp, checked against its answer.
 * @typedef {{ codeVerifier: string, state: string, nonce?: string }} SignInAttempt
 */

/** @returns {SignInAttempt} */
export function newSignInAttempt() {
  return {
    codeVerifier: oauth.generateRandomCodeVerifier(),
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
  };
}

/**
 * Where to send the browser to sign in. AuthWomp answers at redirectUri.
 * @param {SignInAttempt} attempt
 * @param {Record<string, string>} [extraParams] such as prompt
 */
export async function authorizationUrl(attempt, extraParams = {}) {
  const as = await discover();
  const url = new URL(as.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: await oauth.calculatePKCECodeChallenge(attempt.codeVerifier),
    code_challenge_method: 'S256',
    ...extraParams,
  }).toString();
  return url;
}

/** Sends the browser to AuthWomp. It comes back to redirectUri with ?code. */
export async function startSignIn() {
  const attempt = newSignInAttempt();
  const url = await authorizationUrl(attempt);
  sessionStorage.setItem(PENDING_SIGN_IN, JSON.stringify(attempt));
  location.assign(url);
}

/** @param {URL} url */
export function isSignInCallback(url) {
  return url.searchParams.has('code') || url.searchParams.has('error');
}

/**
 * Finishes the sign-in this tab started with startSignIn.
 * @param {URL} callbackUrl
 * @returns {Promise<SignedInUser>}
 */
export async function finishSignIn(callbackUrl) {
  return redeemCallback(callbackUrl, takePendingSignIn());
}

/**
 * Trades the code in the callback URL for an access token, then reads who signed in.
 * @param {URL} callbackUrl
 * @param {SignInAttempt} attempt
 * @returns {Promise<SignedInUser>}
 */
export async function redeemCallback(callbackUrl, attempt) {
  const as = await discover();
  const params = oauth.validateAuthResponse(as, client, callbackUrl, attempt.state);
  const tokens = await oauth.processAuthorizationCodeResponse(
    as,
    client,
    await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      params,
      redirectUri,
      attempt.codeVerifier,
    ),
    { expectedNonce: attempt.nonce },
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

/** The attempt lives only for the trip to AuthWomp and back. */
function takePendingSignIn() {
  const saved = sessionStorage.getItem(PENDING_SIGN_IN);
  sessionStorage.removeItem(PENDING_SIGN_IN);
  if (saved === null) throw new Error('No sign-in was started in this tab.');
  return JSON.parse(saved);
}
