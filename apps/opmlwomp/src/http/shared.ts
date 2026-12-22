import type { PublishedOpmlList, Url } from '@wompland/domain';
import { Hono } from 'hono';

import { listPath } from '../list-path.ts';
import { ownerId } from '../owner.ts';
import type { AppDeps, SignIn } from './app.ts';
import { serverOrigin } from './origin.ts';

/** What other womps may ask OpmlWomp for, on behalf of a person signed in to them. */
export function sharedRoutes({ store, config }: AppDeps, signIn: SignIn): Hono {
  const mayReadTitles = signIn.requirePersonTokenOrAccessToken('opmlwomp.titles.read');
  return new Hono().get('/shared/opml-lists', mayReadTitles, (c) => {
    c.header('Cache-Control', 'no-store');
    const owner = ownerId(c.var.caller.sub);
    const publicName = store.usernames.publicNameOf(owner);
    const lists = store.lists.listFor(owner).map(({ title, slug }): PublishedOpmlList => ({
      title,
      slug,
      url: (serverOrigin(c, config) + listPath(publicName, slug)) as Url,
    }));
    return c.json({ lists });
  });
}
