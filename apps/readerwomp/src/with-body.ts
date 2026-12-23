import type { WompRequest } from '@wompland/oidc-client';

/** A request that sends `body` to another womp's API. */
export function withBody(method: 'POST' | 'PATCH' | 'DELETE', body: object): WompRequest {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}
