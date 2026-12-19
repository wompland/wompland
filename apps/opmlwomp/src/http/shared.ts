import type { PublishedOpmlList, Url } from '@wompland/domain';
import { Hono } from 'hono';

import { listPath } from '../list-path.ts';
import { ownerId } from '../owner.ts';
import type { AppDeps, SignIn } from './app.ts';
import { serverOrigin } from './origin.ts';

/** What other womps may ask OpmlWomp for, on behalf of a person signed in to them. */
export function sharedRoutes({ store, config }: AppDeps, signIn: SignIn): Hono {
  return new Hono().get('/shared/opml-lists', async (c) => {
    c.header('Cache-Control', 'no-store');
    const sub = await signIn.bearerSubject(c);
    if (sub === undefined) return c.json({ error: 'Send a WompLand access token' }, 401);
    const owner = ownerId(sub);
    const publicName = store.usernames.publicNameOf(owner);
    const lists = store.lists.listFor(owner).map(({ title, slug }): PublishedOpmlList => ({
      title,
      slug,
      url: (serverOrigin(c, config) + listPath(publicName, slug)) as Url,
    }));
    return c.json({ lists });
  });
}
