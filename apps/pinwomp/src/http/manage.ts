import { log } from '@wompland/telemetry';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import { NoSuchPinError } from '../errors.ts';
import { messagePage } from '../ui/message.ts';
import type { AppDeps } from './app.ts';
import { manageLookupRoutes } from './manage-lookup.ts';
import { managePinRoutes } from './manage-pins.ts';
import { SHELF_PATH, type ManageEnv } from './manage-request.ts';
import { manageTagRoutes } from './manage-tags.ts';
import { manageTransferRoutes } from './manage-transfer.ts';
import { serverOrigin } from './origin.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

/** Holds an export with tens of thousands of pins. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** The pages where a person saves, finds and changes their own pins. */
export function manageRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { config } = deps;
  const csp = pageCsp(config.signIn?.issuer);
  const routes = new Hono<ManageEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NoSuchPinError) {
      return c.html(messagePage('Not found', 'You have no such pin here.'), 404);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.html(messagePage('Something went wrong', 'Please try again in a moment.'), 500);
  });
  routes.use(async (c, next) => {
    setPageHeaders(c, csp);
    await next();
  });
  routes.use(csrf({ origin: (origin, c) => origin === serverOrigin(c, config) }));
  routes.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.html(messagePage('Too large', 'Files can be up to 10 MB.'), 413),
    }),
  );

  routes.get('/', (c) => c.redirect('/pins'));
  routes.route(SHELF_PATH, managePinRoutes(deps));
  routes.route('/tags', manageTagRoutes(deps));
  routes.route('/lookup', manageLookupRoutes(deps));
  routes.route('/tools', manageTransferRoutes(deps));
  routes.all('*', (c) => c.html(messagePage('Not found', 'There is no page here.'), 404));
  return routes;
}
