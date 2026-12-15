import { issuer } from './config.js';

/** AuthWomp refused to send a template email. */
export class SendError extends Error {
  /**
   * @param {number} status the HTTP status AuthWomp answered with
   * @param {number | undefined} retryAfterSeconds from Retry-After, on a 429
   */
  constructor(status, retryAfterSeconds) {
    super(`AuthWomp answered ${status}`);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Asks AuthWomp to send the template `key`, filled with `values`, as the signed-in person.
 * @param {string} key
 * @param {string} token the access token from sign-in
 * @param {Record<string, string>} values the template's caller fields
 */
export async function sendTemplateEmail(key, token, values) {
  const response = await fetch(new URL(`/email/${key}`, issuer), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(values),
  });
  if (!response.ok) throw new SendError(response.status, retryAfterOf(response));
}

/** @param {Response} response */
function retryAfterOf(response) {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}
