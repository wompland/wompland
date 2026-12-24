import { log } from '@wompland/telemetry';
import { Hono } from 'hono';

import { Turns } from '../turns.ts';
import { buildOrderSchema } from './build-order.ts';
import { buildSite, type BuilderOptions } from './build-site.ts';

/** The builder's one job: build this site, and say what came of it. */
export function builderApp(options: BuilderOptions): Hono {
  const turns = new Turns();
  const app = new Hono();
  app.get('/healthz', (c) => c.text('ok'));
  app.post('/builds', async (c) => {
    const order = buildOrderSchema.parse(await c.req.json());
    return c.json(await turns.take(() => buildSite(order, options)));
  });
  app.onError((error, c) => {
    log.error('A build could not run', error);
    return c.text('The build could not run.', 500);
  });
  return app;
}
