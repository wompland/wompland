import type { PublishedOpmlList, Url } from '@wompland/domain';
import { Hono } from 'hono';

import type { List } from '../db/lists.ts';
import { listPath } from '../list-path.ts';
import { ownerId } from '../owner.ts';
import { wompsReading } from '../sharing.ts';
import type { AppDeps, SignIn } from './app.ts';
import { serverOrigin } from './origin.ts';

/** What other womps may ask OpmlWomp for, on behalf of a person signed in to them. */
export function sharedRoutes(deps: AppDeps, signIn: SignIn): Hono {
  const { store, config } = deps;
  const mayReadTitles = signIn.requirePersonToken('opmlwomp.titles.read');
  return new Hono().get('/shared/opml-lists', mayReadTitles, (c) => {
    c.header('Cache-Control', 'no-store');
    const owner = ownerId(c.var.caller.sub);
    const publicName = store.usernames.publicNameOf(owner);
    // RiverWomp may see the titles of all public lists, but only the owner decides on private ones.
    const mayName = (list: List) =>
      !list.isPrivate ||
      wompsReading(list, deps).some(({ clientId }) => clientId === c.var.caller.clientId);
    const lists = store.lists
      .listFor(owner)
      .filter(mayName)
      .map(({ title, slug, isPrivate }): PublishedOpmlList => ({
        title,
        slug,
        url: (serverOrigin(c, config) + listPath(publicName, slug)) as Url,
        ...(isPrivate && { private: true }),
      }));
    return c.json({ lists });
  });
}
