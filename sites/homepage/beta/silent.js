import { authorizationUrl, newSignInAttempt, redeemCallback } from './auth.js';

/** Long enough for AuthWomp to answer, short enough that nobody waits on it for long. */
const TIMEOUT_MS = 4000;

/**
 * @typedef {{ kind: 'signedIn', user: import('./auth.js').SignedInUser }
 *   | { kind: 'signedOut' }} SignInCheck
 */

/** @type {SignInCheck} */
const SIGNED_OUT = { kind: 'signedOut' };

/**
 * Asks AuthWomp, in a hidden frame and without showing anything, who is signed in. A refusal,
 * an error or no answer in time all count as signed out.
 * @returns {Promise<SignInCheck>}
 */
export async function checkSignIn() {
  const done = new AbortController();
  try {
    const user = await Promise.race([signInSilently(done.signal), failAfter(TIMEOUT_MS, done.signal)]);
    return { kind: 'signedIn', user };
  } catch {
    return SIGNED_OUT;
  } finally {
    done.abort();
  }
}

/**
 * In the hidden frame, AuthWomp's answer lands on the beta page. The page hands it to the
 * window that asked, and does nothing else.
 */
export function isSilentCallbackFrame() {
  return window.parent !== window;
}

export function handCallbackToParent() {
  window.parent.postMessage(location.href, location.origin);
}

/** @param {AbortSignal} signal */
async function signInSilently(signal) {
  const attempt = newSignInAttempt();
  const url = await authorizationUrl(attempt, { prompt: 'none' });
  return redeemCallback(await callbackInFrame(url, attempt.state, signal), attempt);
}

/**
 * Loads url in a hidden frame and waits for the frame to hand back its callback for this state.
 * @param {URL} url
 * @param {string} state
 * @param {AbortSignal} signal removes the frame and stops listening
 * @returns {Promise<URL>}
 */
function callbackInFrame(url, state, signal) {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = url.href;
    addEventListener(
      'message',
      (event) => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        const callback = new URL(event.data);
        if (callback.searchParams.get('state') === state) resolve(callback);
      },
      { signal },
    );
    signal.addEventListener('abort', () => frame.remove());
    document.body.append(frame);
  });
}

/**
 * @param {number} ms
 * @param {AbortSignal} signal stops the clock
 * @returns {Promise<never>}
 */
function failAfter(ms, signal) {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`AuthWomp did not answer in ${ms} ms`)), ms);
    signal.addEventListener('abort', () => clearTimeout(timer));
  });
}
