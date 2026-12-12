import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { analyzePipe } from '../core/analyze.ts';
import type { Pipe } from '../core/pipe.ts';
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
  return new Hono<ApiEnv>()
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
    .post('/analyze', async (c) => c.json(analyzePipe(await parseBody(c, pipeDraftSchema))))
    .route('/', pipeRoutes(store, runner));
}

/** The environment of the routes on one pipe, which is set once its owner is known to be asking. */
interface PipeEnv {
  Variables: ApiEnv['Variables'] & { pipe: Pipe };
}

/** Everything under /pipes/:id. Someone else's pipe is not found, whatever the route. */
function pipeRoutes(store: Store, runner: Runner): Hono<PipeEnv> {
  const routes = new Hono<PipeEnv>().basePath('/pipes/:id');
  routes.use('*', async (c, next) => {
    c.set('pipe', store.getOwnedPipe(c.var.owner, c.req.param('id')));
    await next();
  });
  routes.get('/', (c) => c.json(c.var.pipe));
  routes.put('/', async (c) => {
    const draft = await parseBody(c, pipeDraftSchema);
    return c.json(store.updatePipe(c.var.owner, { id: c.var.pipe.id, ...draft }));
  });
  routes.delete('/', (c) => {
    store.deletePipe(c.var.owner, c.var.pipe.id);
    return c.body(null, 204);
  });
  // Answers at once: a run can outlast what browsers and proxies wait for.
  routes.post('/runs', (c) => {
    const { all } = runQuerySchema.parse(c.req.query());
    // RunTelemetry logs a run that crashes.
    runner.request(c.var.pipe.id, all ? 'run-all' : 'manual').catch(() => undefined);
    return c.json(runner.progress(c.var.pipe.id) ?? null, 202);
  });
  routes.get('/runs', (c) => {
    const { limit } = runsQuerySchema.parse(c.req.query());
    return c.json(store.listRuns(c.var.pipe.id, limit));
  });
  routes.get('/run-progress', (c) => c.json(runner.progress(c.var.pipe.id) ?? null));
  routes.get('/run-log', (c) => {
    const { after } = runLogQuerySchema.parse(c.req.query());
    return c.json(runner.logAfter(c.var.pipe.id, after));
  });
  routes.post('/stop', (c) => {
    runner.stop(c.var.pipe.id);
    return c.body(null, 204);
  });
  return routes;
}

async function parseBody<T>(c: Context, schema: z.ZodType<T, unknown>): Promise<T> {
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
