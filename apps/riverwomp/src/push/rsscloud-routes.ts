import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { CallbackDeps } from './context.ts';
import { RSSCLOUD_PATH } from './rsscloud.ts';

/** A notification is `url=<resource>`, and a challenge is that plus a short token. */
const MAX_NOTIFY_BYTES = 8 * 1024;

/** True for a list or feed River asked a cloud server to watch. */
function isRegistered(deps: CallbackDeps, url: string | undefined): url is string {
  return !!url && deps.subscriptions.get(url)?.protocol === 'rsscloud';
}

/**
 * The cloud server proves the callback is River's by having it echo a challenge. River echoes one
 * for any URL, so the answer does not say what it follows. A notification for a URL that it did
 * not register does nothing.
 */
function answerChallenge(c: Context): Response {
  const challenge = c.req.query('challenge');
  return challenge === undefined ? c.body(null, 404) : c.text(challenge);
}

async function notifiedUrl(c: Context): Promise<string | undefined> {
  try {
    const { url } = await c.req.parseBody();
    return typeof url === 'string' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** 200 for anything a cloud server could send: it counts the rest against the registration. */
async function receiveNotification(c: Context, deps: CallbackDeps): Promise<Response> {
  const url = await notifiedUrl(c);
  if (isRegistered(deps, url)) deps.onNotify(url);
  return c.text('');
}

export function rssCloudRoutes(deps: CallbackDeps): Hono {
  const routes = new Hono();
  routes.get(RSSCLOUD_PATH, answerChallenge);
  routes.post(RSSCLOUD_PATH, bodyLimit({ maxSize: MAX_NOTIFY_BYTES }), (c) =>
    receiveNotification(c, deps),
  );
  return routes;
}
