import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { analyzePipe } from '../core/analyze.ts';
import { pipeDraftSchema } from '../core/pipe.ts';
import { transformerById, transformerIds } from '../core/transformers/index.ts';
import type { Runner } from './runner.ts';
import type { OwnerId, Store } from './store.ts';

/** The Hono environment of the API: who is asking, set before these routes run. */
export interface ApiEnv {
  Variables: { owner: OwnerId };
}

const runQuerySchema = z.object({ all: z.stringbool().default(false) });
const runsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

const runLogQuerySchema = z.object({ after: z.coerce.number().int().min(0).default(0) });

/** The admin's API. Each person sees and changes only the pipes they own. */
export function apiRoutes(store: Store, runner: Runner): Hono<ApiEnv> {
  return (
    new Hono<ApiEnv>()
      .get('/me', (c) => c.json({ publicName: store.publicNameOf(c.var.owner) }))
      .get('/transformers', (c) => c.json(transformerIds.map(describeTransformer)))
      .get('/pipes', (c) =>
        c.json(
          store
            .listPipes(c.var.owner)
            .map((pipe) => ({ ...pipe, lastRun: store.listRuns(pipe.id, 1)[0] ?? null })),
        ),
      )
      .post('/pipes', async (c) =>
        c.json(store.createPipe(c.var.owner, await parseBody(c, pipeDraftSchema)), 201),
      )
      .get('/pipes/:id', (c) => c.json(store.getOwnedPipe(c.var.owner, c.req.param('id'))))
      .put('/pipes/:id', async (c) => {
        const draft = await parseBody(c, pipeDraftSchema);
        return c.json(store.updatePipe(c.var.owner, { id: c.req.param('id'), ...draft }));
      })
      .delete('/pipes/:id', (c) => {
        store.deletePipe(c.var.owner, c.req.param('id'));
        return c.body(null, 204);
      })
      // Answers at once: a run can outlast what browsers and proxies wait for.
      .post('/pipes/:id/runs', (c) => {
        const id = c.req.param('id');
        store.getOwnedPipe(c.var.owner, id);
        const { all } = runQuerySchema.parse(c.req.query());
        // RunTelemetry logs a run that crashes.
        runner.request(id, all ? 'run-all' : 'manual').catch(() => undefined);
        return c.json(runner.progress(id) ?? null, 202);
      })
      .get('/pipes/:id/run-progress', (c) => {
        const id = c.req.param('id');
        store.getOwnedPipe(c.var.owner, id);
        return c.json(runner.progress(id) ?? null);
      })
      .get('/pipes/:id/run-log', (c) => {
        const id = c.req.param('id');
        store.getOwnedPipe(c.var.owner, id);
        return c.json(runner.logAfter(id, runLogQuerySchema.parse(c.req.query()).after));
      })
      .post('/pipes/:id/stop', (c) => {
        const id = c.req.param('id');
        store.getOwnedPipe(c.var.owner, id);
        runner.stop(id);
        return c.body(null, 204);
      })
      .get('/pipes/:id/runs', (c) => {
        const id = c.req.param('id');
        store.getOwnedPipe(c.var.owner, id);
        const { limit } = runsQuerySchema.parse(c.req.query());
        return c.json(store.listRuns(id, limit));
      })
      .post('/analyze', async (c) => c.json(analyzePipe(await parseBody(c, pipeDraftSchema))))
  );
}

async function parseBody<T>(c: Context<ApiEnv>, schema: z.ZodType<T, unknown>): Promise<T> {
  return schema.parse(await c.req.json());
}

function describeTransformer(id: (typeof transformerIds)[number]) {
  const transformer = transformerById(id);
  return {
    id,
    label: transformer.label,
    description: transformer.description,
    configSchema: z.toJSONSchema(transformer.configSchema, { io: 'input' }),
    defaultConfig: transformer.defaultConfig,
    ports: transformer.ports(transformer.defaultConfig),
  };
}
