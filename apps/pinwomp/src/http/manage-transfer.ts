import { Hono } from 'hono';

import { importPins, NotPinboardError, pinboardEntry, readPinboard } from '../pinboard.ts';
import { importedPage, toolsPage } from '../ui/tools.ts';
import type { AppDeps } from './app.ts';
import type { ManageContext, ManageEnv } from './manage-request.ts';
import { serverOrigin } from './origin.ts';

/** Ways into PinWomp and out of it: the bookmarklet, agents, and the files of Pinboard. */
export function manageTransferRoutes({ store, config, signIn }: AppDeps): Hono<ManageEnv> {
  const tools = (c: ManageContext, problem?: string) =>
    toolsPage({
      origin: serverOrigin(c, config),
      takesAgents: signIn?.connectsWomps === true,
      problem,
    });
  const routes = new Hono<ManageEnv>();

  routes.get('/', (c) => c.html(tools(c)));
  routes.post('/import', async (c) => {
    const { file } = await c.req.parseBody();
    if (!(file instanceof File) || file.size === 0) {
      return c.html(tools(c, 'Choose the JSON file that Pinboard made.'), 400);
    }
    try {
      const entries = readPinboard(await file.text());
      return c.html(importedPage(importPins(store, c.var.owner, entries)));
    } catch (error) {
      if (!(error instanceof NotPinboardError)) throw error;
      return c.html(tools(c, error.message), 400);
    }
  });
  routes.get('/pinboard.json', (c) => {
    const date = new Date().toISOString().slice(0, 10);
    c.header('Content-Disposition', `attachment; filename="pinwomp_export_${date}.json"`);
    return c.json(store.pins.all({ owner: c.var.owner, shelf: 'pins' }).map(pinboardEntry));
  });
  return routes;
}
