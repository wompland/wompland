import { Hono } from 'hono';

import { UnreadablePageError } from '../page-details.ts';
import { pinnableUrl, shelfOf } from '../pin.ts';
import type { AppDeps } from './app.ts';
import type { ManageEnv } from './manage-request.ts';

/** What the script of the form asks about the address that someone types. */
export function manageLookupRoutes({ store, readPageDetails }: AppDeps): Hono<ManageEnv> {
  const routes = new Hono<ManageEnv>();

  routes.get('/pin', (c) => {
    const url = pinnableUrl(c.req.query('url') ?? '');
    const pin = url && store.pins.findByUrl(c.var.owner, url);
    return c.json(pin ? { id: pin.id, edit: `/${shelfOf(pin)}/${pin.id}/edit` } : {});
  });
  routes.get('/page', async (c) => {
    const url = pinnableUrl(c.req.query('url') ?? '');
    if (url === undefined) return c.json({ error: 'That is not a web address.' }, 400);
    try {
      return c.json(await readPageDetails(url));
    } catch (error) {
      if (!(error instanceof UnreadablePageError)) throw error;
      return c.json({ error: error.message }, 502);
    }
  });
  return routes;
}
