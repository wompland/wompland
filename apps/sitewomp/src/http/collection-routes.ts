import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import type { Sites } from '../db/sites.ts';
import { collectionEntryRoutes } from './collection-entry-routes.ts';
import { collectionNewRoutes } from './collection-new-routes.ts';
import { CollectionPages } from './collection-pages.ts';
import { collectionTrashRoutes } from './collection-trash-routes.ts';
import { collectionFinder } from './own-collection.ts';
import type { SiteContentDeps } from './site-content.ts';

export interface CollectionRoutesDeps extends SiteContentDeps {
  sites: Sites;
  config: Pick<Config, 'signIn'>;
}

/** What the routes of each subject share. */
export type CollectionDeps = CollectionRoutesDeps &
  ReturnType<typeof collectionFinder> & { pages: CollectionPages };

/** Where a person edits the content of their sites. */
export function collectionRoutes(routesDeps: CollectionRoutesDeps): Hono<OidcEnv> {
  const pages = new CollectionPages(routesDeps);
  const deps = { ...routesDeps, ...collectionFinder(routesDeps), pages };
  const routes = new Hono<OidcEnv>().basePath('/sites/:name/collections/:collection');
  routes.get(
    '/',
    deps.withCollection((c, asked) => pages.showList(c, asked)),
  );
  routes.route('/', collectionNewRoutes(deps));
  routes.route('/', collectionEntryRoutes(deps));
  routes.route('/', collectionTrashRoutes(deps));
  return routes;
}
