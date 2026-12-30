import { log } from '@wompland/telemetry';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import { NotFoundError } from '../errors.ts';
import { messagePage, ownListsPage } from '../ui/lists.ts';
import type { AppDeps } from './app.ts';
import { manageAdditionRoutes } from './manage-additions.ts';
import { manageFeedRoutes } from './manage-feeds.ts';
import { manageFolderRoutes } from './manage-folders.ts';
import { manageIncludeRoutes } from './manage-includes.ts';
import { manageListRoutes } from './manage-lists.ts';
import { ManagePages } from './manage-pages.ts';
import type { ManageEnv } from './manage-request.ts';
import { serverOrigin } from './origin.ts';

/** Holds an OPML file with as many feeds as a list may have. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The pages where a person sees and changes their own lists, with what is in them. */
export function manageRoutes(deps: AppDeps): Hono<ManageEnv> {
  const { store, config } = deps;
  const pages = new ManagePages(deps);
  const routes = new Hono<ManageEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof NotFoundError) {
      const message = 'You have no such list, or it has no such feed or folder.';
      return pages.show(c, messagePage('Not found', message), 404);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    const message = 'Please try again in a moment.';
    return pages.show(c, messagePage('Something went wrong', message), 500);
  });
  routes.use(csrf({ origin: (origin, c) => origin === serverOrigin(c, config) }));
  routes.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => pages.show(c, messagePage('Too large', 'Files can be up to 4 MB.'), 413),
    }),
  );

  routes.get('/', (c) => pages.show(c, ownListsPage(store.lists.listFor(c.var.owner))));
  routes.route('/lists', manageListRoutes(deps));
  routes.route('/lists', manageAdditionRoutes(deps));
  routes.route('/lists', manageFeedRoutes(deps));
  routes.route('/lists', manageIncludeRoutes(deps));
  routes.route('/lists', manageFolderRoutes(deps));
  routes.all('*', (c) => pages.show(c, messagePage('Not found', 'There is no page here.'), 404));
  return routes;
}
