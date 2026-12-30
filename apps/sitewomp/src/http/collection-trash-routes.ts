import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { pagePathOf, refuseTaken } from '../content/addresses.ts';
import { trashOf } from '../content/collections.ts';
import { collectionPath } from '../ui/admin.ts';
import type { CollectionDeps } from './collection-routes.ts';
import { lastText } from './entry-form.ts';
import type { Asked } from './own-collection.ts';
import { authorOf, problemIn } from './site-content.ts';
import { takenBy } from './taken-by.ts';

/** Moves entries to the trash and back, and deletes them. */
export function collectionTrashRoutes(deps: CollectionDeps): Hono<OidcEnv> {
  const { collections, pages, withTurn } = deps;
  /** Changes where an entry is, and shows the list again. */
  const act = (work: (asked: Asked, entry: string, version: string) => Promise<void>) =>
    withTurn(async (c, asked) => {
      const version = lastText(await c.req.formData(), 'version') ?? '';
      try {
        await work(asked, c.req.param('entry') ?? '', version);
        return c.redirect(collectionPath(asked.site.name, asked.name), 303);
      } catch (error) {
        return pages.showList(c, asked, problemIn(error));
      }
    });

  const routes = new Hono<OidcEnv>();

  routes.post(
    '/entries/:entry/delete',
    act((asked, name, version) => {
      const { site, collection } = asked;
      const trash = trashOf(collection);
      const place = { site, collection, name };
      if (trash === undefined) return collections.remove(place, version, authorOf(site));
      return collections.move(place, trash, version, authorOf(site));
    }),
  );

  routes.post(
    '/trash/:entry/restore',
    act(async (asked, name, version) => {
      const { site, collection, settings } = asked;
      const trash = trashOf(collection);
      if (trash === undefined) return;
      const place = { site, collection: trash, name };
      const entry = await collections.open(place);
      if (entry !== undefined && entry.data.draft !== true) {
        const path = pagePathOf(collection, entry, settings.wikiBase);
        refuseTaken(path, await takenBy(collections, asked, ''));
      }
      await collections.move(place, collection, version, authorOf(site));
    }),
  );

  routes.post(
    '/trash/:entry/delete',
    act(async ({ site, collection }, name, version) => {
      const trash = trashOf(collection);
      if (trash === undefined) return;
      await collections.remove({ site, collection: trash, name }, version, authorOf(site));
    }),
  );

  return routes;
}
