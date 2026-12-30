import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { addressOn, pagePathOf, settledAddress } from '../content/addresses.ts';
import type { Entry } from '../content/collections.ts';
import { BuildIsRunning } from '../content/content-files.ts';
import { entryPath } from '../ui/collection.ts';
import { summaryOf } from '../ui/entry-summary.ts';
import type { NotSaved, ShownEntry } from '../ui/entry.ts';
import type { CollectionDeps } from './collection-routes.ts';
import { bodyIn, lastText, refuseIncomplete, sentData, typedEntry } from './entry-form.ts';
import type { Asked } from './own-collection.ts';
import { sentFrom } from './sent-from.ts';
import { authorOf, problemIn } from './site-content.ts';
import { takenBy } from './taken-by.ts';

/** Opens an entry to edit it, and saves it. */
export function collectionEntryRoutes(deps: CollectionDeps): Hono<OidcEnv> {
  const { collections, pages, withCollection, withTurn } = deps;
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/entries/:entry',
    withCollection(async (c, asked) => {
      const name = c.req.param('entry') ?? '';
      try {
        const entry = await collections.open({ ...asked, name });
        if (entry === undefined) return c.notFound();
        return await pages.showEntry(c, asked, { content: entry, saved: savedAs(asked, entry) });
      } catch (error) {
        if (error instanceof BuildIsRunning) throw error;
        return pages.showList(c, asked, `${name}.md cannot be opened. ${problemIn(error)}`);
      }
    }),
  );

  routes.post(
    '/entries/:entry',
    withTurn(async (c, asked) => {
      const { site, collection, timeZone } = asked;
      const place = { ...asked, name: c.req.param('entry') ?? '' };
      const { name } = place;
      const sent = await sentFrom(c, asked, false);
      const version = lastText(sent.form, 'version') ?? '';
      try {
        const taken = await takenBy(collections, asked, name);
        const data = (current: Entry['data']) => {
          const changes = sentData(sent);
          const after = { name, data: { ...current, ...changes } };
          refuseIncomplete(sent, after.data);
          const before = current.draft === true ? undefined : { name, data: current };
          const move = { collection, timeZone, before, after, isNamed: false, taken };
          return { ...changes, ...settledAddress(move) };
        };
        await collections.change(place, { version, data, body: bodyIn(sent.form) }, authorOf(site));
        return c.redirect(entryPath(site.name, asked.name, place.name), 303);
      } catch (error) {
        const problem = problemIn(error);
        // Nobody should lose what they wrote. Whoever saves again has seen what they replace.
        const current = await collections.open(place).catch(() => undefined);
        const content = typedEntry(sent, current?.data ?? {});
        const isOld = current !== undefined && current.version !== version;
        const notSaved: NotSaved = { problem, replaces: isOld ? current : undefined };
        const saved = current ?? { name, version, data: sent.seen, body: '' };
        return pages.showEntry(c, asked, { content, saved: savedAs(asked, saved), notSaved });
      }
    }),
  );

  return routes;
}

function savedAs(asked: Asked, entry: Entry): ShownEntry['saved'] {
  const { collection, shown, settings } = asked;
  const { status } = summaryOf(collection, entry, Temporal.Now.instant());
  const isShown = status === 'published' || status === 'unlisted';
  const path = isShown ? pagePathOf(collection, entry, settings.wikiBase) : undefined;
  return { ...entry, status, address: path && addressOn(shown.address, path) };
}
