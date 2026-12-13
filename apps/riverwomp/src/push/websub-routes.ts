import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { Subscription } from '../types.ts';
import type { CallbackDeps } from './context.ts';
import { isValidSignature } from './signature.ts';
import {
  feedUrlFromCallbackId,
  isCallbackToken,
  WEBSUB_LEASE_SECONDS,
  WEBSUB_PATH,
} from './websub.ts';

const MIN_LEASE_SECONDS = 60 * 60;
const MAX_LEASE_SECONDS = 30 * 24 * 60 * 60;

/** A hub's verification GET, with the subscription it names when River wants that topic. */
interface Intent {
  query: Record<string, string | undefined>;
  wanted: Subscription | undefined;
}

/** The subscription a callback URL names, and only when the URL carries its token. */
function addressed(c: Context, deps: CallbackDeps): Subscription | undefined {
  const sub = deps.subscriptions.get(feedUrlFromCallbackId(c.req.param('id') ?? ''));
  if (sub?.protocol !== 'websub') return undefined;
  return isCallbackToken(sub, c.req.param('token') ?? '') ? sub : undefined;
}

/** A lease is the hub's to grant, but not to set to minutes or to centuries. */
function leaseSeconds(query: Record<string, string | undefined>): number {
  const granted = Number(query['hub.lease_seconds']);
  if (!Number.isInteger(granted) || granted <= 0) return WEBSUB_LEASE_SECONDS;
  return Math.min(Math.max(granted, MIN_LEASE_SECONDS), MAX_LEASE_SECONDS);
}

/** A hub confirms a request River made, so there is one to confirm only while it is pending. */
function confirmSubscribe({ query, wanted }: Intent, deps: CallbackDeps): boolean {
  if (!wanted || !deps.pending.has(wanted.resourceUrl, deps.now())) return false;
  const now = deps.now().getTime();
  deps.subscriptions.put({
    ...wanted,
    whenConfirmed: new Date(now).toISOString(),
    expiresAt: new Date(now + leaseSeconds(query) * 1000).toISOString(),
    lastError: null,
  });
  return true;
}

/** Agrees only once River has let go of the topic. */
function confirmUnsubscribe({ wanted }: Intent): boolean {
  return !wanted;
}

/**
 * A hub may deny at any time, so this does not wait for a pending request. The token
 * in the callback URL is what shows the denial comes from the hub.
 */
function recordDenial({ query, wanted }: Intent, deps: CallbackDeps): boolean {
  if (!wanted) return false;
  const reason = query['hub.reason'] ?? 'no reason given';
  const lastError = `Hub denied the subscription: ${reason}`;
  deps.log(`push: websub ${wanted.resourceUrl} at ${wanted.endpoint}: ${lastError}`);
  deps.subscriptions.put({ ...wanted, whenConfirmed: null, expiresAt: null, lastError });
  return true;
}

const INTENT_HANDLERS: Record<string, (intent: Intent, deps: CallbackDeps) => boolean> = {
  subscribe: confirmSubscribe,
  unsubscribe: confirmUnsubscribe,
  denied: recordDenial,
};

function verifyIntent(c: Context, deps: CallbackDeps): Response {
  const query = c.req.query();
  const sub = addressed(c, deps);
  const wanted = sub?.topic === query['hub.topic'] ? sub : undefined;
  const accepted = INTENT_HANDLERS[query['hub.mode'] ?? '']?.({ query, wanted }, deps);
  return accepted ? c.text(query['hub.challenge'] ?? '') : c.body(null, 404);
}

/**
 * River re-fetches the feed instead of parsing the pushed body. A bad signature still
 * gets a 2xx, as the spec asks, so a forger learns nothing. 410 tells the hub to stop.
 */
async function receiveContent(c: Context, deps: CallbackDeps): Promise<Response> {
  const sub = addressed(c, deps);
  if (!sub) return c.body(null, 410);
  const body = new Uint8Array(await c.req.arrayBuffer());
  if (isValidSignature(c.req.header('x-hub-signature'), body, sub.secret))
    deps.onNotify(sub.resourceUrl);
  else deps.log(`push: websub ${sub.resourceUrl}: ignored a push with a bad signature`);
  return c.text('');
}

export function webSubRoutes(deps: CallbackDeps): Hono {
  const routes = new Hono();
  const path = `${WEBSUB_PATH}/:id/:token`;
  routes.get(path, (c) => verifyIntent(c, deps));
  routes.post(path, bodyLimit({ maxSize: deps.maxBodyBytes }), (c) => receiveContent(c, deps));
  return routes;
}
