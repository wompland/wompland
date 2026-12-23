import type { WompRequest } from '@wompland/oidc-client';

/** A request that sends `body` to another womp's API. */
export function postOf(body: object): WompRequest {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}
