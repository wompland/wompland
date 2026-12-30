import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { settledAddress } from '../content/addresses.ts';
import { kindWithId } from '../content/post-kinds.ts';
import { entryPath } from '../ui/collection.ts';
import type { CollectionDeps } from './collection-routes.ts';
import { bodyIn, lastText, newName, refuseIncomplete, sentData, typedEntry } from './entry-form.ts';
import { sentFrom } from './sent-from.ts';
import { authorOf, problemIn } from './site-content.ts';
import { takenBy } from './taken-by.ts';

/** Starts an entry, and adds it to its collection. */
export function collectionNewRoutes(deps: CollectionDeps): Hono<OidcEnv> {
  const { collections, pages, withCollection, withTurn } = deps;
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/new',
    withCollection((c, asked) => {
      const kind = kindWithId(c.req.query('kind') ?? '');
      return pages.showEntry(c, asked, { content: { data: {}, body: '' }, kind });
    }),
  );

  /** From the desk, where a person wrote something before they chose what it is. */
  routes.post(
    '/compose',
    withCollection(async (c, asked) => {
      const sent = await sentFrom(c, asked, true);
      const kind = kindWithId(lastText(sent.form, 'kind') ?? '');
      const text = bodyIn(sent.form).trim();
      const [, url, rest = ''] = /^(https?:\/\/\S+)\s*([\s\S]*)$/.exec(text) ?? [];
      if (kind?.relation !== undefined && url !== undefined) {
        const content = { data: { [kind.relation]: url }, body: rest };
        return pages.showEntry(c, asked, { content, kind });
      }
      const isTitle = kind?.id === 'article' && text !== '' && !text.includes('\n');
      const content = isTitle ? { data: { title: text }, body: '' } : { data: {}, body: text };
      return pages.showEntry(c, asked, { content, kind });
    }),
  );

  routes.post(
    '/new',
    withTurn(async (c, asked) => {
      const { site, collection, name, timeZone } = asked;
      const sent = await sentFrom(c, asked, true);
      try {
        const data = sentData(sent);
        refuseIncomplete(sent, data);
        const after = { name: newName(sent, data), data };
        const taken = await takenBy(collections, asked, '');
        const isNamed = (lastText(sent.form, 'slug') ?? '').trim() !== '';
        const move = { collection, timeZone, before: undefined, after, isNamed, taken };
        const address = settledAddress(move);
        const entry = {
          name: after.name,
          data: { ...data, ...address },
          body: bodyIn(sent.form),
          canRename: collection.type === 'posts',
        };
        const added = await collections.add(site, collection, entry, authorOf(site));
        return c.redirect(entryPath(site.name, name, added), 303);
      } catch (error) {
        const notSaved = { problem: problemIn(error) };
        const kind = kindWithId(lastText(sent.form, 'kind') ?? '');
        const slug = lastText(sent.form, 'slug') ?? '';
        return pages.showEntry(c, asked, { content: typedEntry(sent, {}), kind, slug, notSaved });
      }
    }),
  );

  return routes;
}
