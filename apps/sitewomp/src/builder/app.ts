import { log } from '@wompland/telemetry';
import { Hono } from 'hono';

import { Turns } from '../turns.ts';
import { buildOrderSchema, type BuildOrder, type BuildResult } from './build-order.ts';

/** The builder's one job: build this site, and say what came of it. */
export function builderApp(build: (order: BuildOrder) => Promise<BuildResult>): Hono {
  const turns = new Turns();
  const app = new Hono();
  app.get('/healthz', (c) => c.text('ok'));
  app.post('/builds', async (c) => {
    const order = buildOrderSchema.parse(await c.req.json());
    return c.json(await turns.take(() => build(order)));
  });
  /** Answers when no build runs any more, also one that nobody waits for since SiteWomp restarted. */
  app.get('/idle', async (c) => {
    await turns.take(() => Promise.resolve());
    return c.text('ok');
  });
  app.onError((error, c) => {
    log.error('A build could not run', error);
    return c.text('The build could not run.', 500);
  });
  return app;
}
