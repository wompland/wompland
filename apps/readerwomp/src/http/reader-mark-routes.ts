import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { z } from 'zod';

import { queryOf, startOf } from '../list-address.ts';
import type { AppDeps } from './app.ts';
import { personOf } from './person-context.ts';
import { addressOf, id, moment, shownListIn } from './reader-request.ts';

/** The ids that a form names under one word, such as `read=12&read=13`. */
const ids = z.preprocess((value) => (value === undefined ? [] : [value].flat()), z.array(id));
const marksSchema = z.object({ read: ids, unread: ids, star: ids, unstar: ids });

/** Marks posts as read or starred, one by one or a whole list at once. */
export function readerMarkRoutes({ store }: AppDeps): Hono<OidcEnv> {
  const { posts } = store;
  const routes = new Hono<OidcEnv>();

  /** The script sends no `back`, and gets no page. */
  routes.post('/marks', async (c) => {
    const person = personOf(c);
    const form = await c.req.parseBody({ all: true });
    const { read, unread, star, unstar } = marksSchema.parse(form);
    const now = new Date();
    store.transaction(() => {
      posts.setRead(person, read, true, now);
      posts.setRead(person, unread, false, now);
      posts.setStarred(person, star, true, now);
      posts.setStarred(person, unstar, false, now);
    });
    if (form.back === undefined) return c.body(null, 204);
    const [marked] = [...read, ...unread, ...star, ...unstar];
    return c.redirect(`${addressOf(shownListIn(form.back))}#post-${marked}`, 303);
  });

  /** Opens a post for someone without the script, or closes it when it names none. */
  routes.post('/open', async (c) => {
    const { back, post } = await c.req.parseBody();
    const openPost = id.optional().catch(undefined).parse(post);
    const shown = { ...shownListIn(back), openPost };
    if (openPost === undefined) return c.redirect(addressOf(shown), 303);
    posts.setRead(personOf(c), [openPost], true, new Date());
    return c.redirect(`${addressOf(shown)}#post-${openPost}`, 303);
  });

  routes.post('/read-all', async (c) => {
    const { back, until, marked } = await c.req.parseBody();
    const shown = startOf(shownListIn(back));
    const now = new Date();
    posts.markAllRead(personOf(c), shown.scope, moment.parse(until), now);
    // Marking nothing must not take away the undo of the time before.
    const undoable =
      posts.countMarkedRead(personOf(c), now) === 0 && marked ? marked : now.getTime();
    const query = queryOf(shown);
    return c.redirect(
      `/${query}${query === '' ? '?' : '&'}marked=${moment.parse(undoable).getTime()}`,
      303,
    );
  });

  routes.post('/read-all/undo', async (c) => {
    const { back, marked } = await c.req.parseBody();
    posts.undoMarkAllRead(personOf(c), moment.parse(marked));
    return c.redirect(addressOf(shownListIn(back)), 303);
  });

  return routes;
}
