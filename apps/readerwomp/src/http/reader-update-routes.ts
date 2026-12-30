import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { z } from 'zod';

import { startOf } from '../list-address.ts';
import { subscriptionsOf, unreadIn } from '../subscriptions.ts';
import type { AppDeps } from './app.ts';
import { personOf } from './person-context.ts';
import { addressOf, id, moment, shownListIn } from './reader-request.ts';
import { syncForAWhile } from './sync-for-a-while.ts';

/** A first sync takes longer than anyone waits. It goes on after the answer. */
const REFRESH_WAIT_MS = 8_000;

/** What a page shows: the query of its list, when it was loaded, and its rows. */
const onPageSchema = z.object({ list: z.string(), since: moment, posts: z.array(id).max(1_500) });

/** Says what is new since a page was loaded, and gets newer posts. */
export function readerUpdateRoutes({ store, syncs }: AppDeps): Hono<OidcEnv> {
  const { posts } = store;
  const routes = new Hono<OidcEnv>();

  /** What happened since the page that asks was loaded, here or in an app. */
  routes.post('/updates', async (c) => {
    const person = personOf(c);
    const onPage = onPageSchema.parse(await c.req.json().catch(() => undefined));
    const shown = shownListIn(onPage.list);
    const receivedSince = new Date(onPage.since.getTime() + 1);
    const subscriptions = subscriptionsOf(store, person);
    c.header('Cache-Control', 'no-store');
    return c.json({
      newPosts: posts.ids(person, { view: shown.view, scope: shown.scope, receivedSince }).length,
      posts: posts.states(person, onPage.posts),
      unread: {
        all: subscriptions.unread,
        shown: unreadIn(shown, subscriptions),
        feeds: subscriptions.feeds.map(({ id, unread }) => ({ id, unread })),
        folders: subscriptions.folders.map(({ title, unread }) => ({ title, unread })),
      },
    });
  });

  routes.post('/refresh', async (c) => {
    const { back } = await c.req.parseBody();
    await syncForAWhile(syncs, personOf(c), REFRESH_WAIT_MS);
    return c.redirect(addressOf(startOf(shownListIn(back))), 303);
  });

  return routes;
}
