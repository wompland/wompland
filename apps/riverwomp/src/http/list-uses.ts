import type { ListUse, Url } from '@wompland/domain';
import { Hono } from 'hono';

import { ownerId } from '../owner.ts';
import type { AppDeps, SignIn } from './app.ts';
import { serverOrigin } from './origin.ts';
import { shownRiver } from './shown-river.ts';

/** Which OpmlWomp lists a person has rivers of, so that OpmlWomp can link to those rivers. */
export function listUseRoutes({ store, config }: AppDeps, signIn: SignIn): Hono {
  const mayRead = signIn.requirePersonToken('riverwomp.list-uses.read');
  return new Hono().get('/shared/list-uses', mayRead, (c) => {
    c.header('Cache-Control', 'no-store');
    const { base } = serverOrigin(c, config);
    const uses = store.rivers
      .listFor(ownerId(c.var.caller.sub))
      .filter(({ opmlUrl }) => new URL(opmlUrl).origin === config.opmlWompOrigin)
      .map((river): ListUse => {
        const { path, title, opmlUrl } = shownRiver(store, river);
        return { title, url: new URL(path, base).href as Url, list: { url: opmlUrl as Url } };
      });
    return c.json({ uses });
  });
}
