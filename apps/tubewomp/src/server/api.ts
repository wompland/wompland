import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { analyzePipe } from '../core/analyze.ts';
import type { Pipe } from '../core/pipe.ts';
import { pipeDraftSchema } from '../core/pipe.ts';
import { possibleStarts } from '../core/resume.ts';
import { transformerById, transformerIds } from '../core/transformers/index.ts';
import { NotFoundError } from './errors.ts';
import type { Runner } from './runner.ts';
import type { OwnerId, Store } from './store.ts';

/** The Hono environment of the API: who is asking, set before these routes run. */
export interface ApiEnv {
  Variables: { owner: OwnerId };
}

const runQuerySchema = z.object({
  all: z.stringbool().default(false),
  from: z.string().min(1).optional(),
});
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
    const { all, from } = runQuerySchema.parse(c.req.query());
    const { pipe } = c.var;
    if (from !== undefined && !pipe.blocks.some((block) => block.id === from)) {
      throw new NotFoundError(`The pipe has no block "${from}"`);
    }
    // RunTelemetry logs a run that crashes.
    runner.request(pipe.id, all ? 'run-all' : 'manual', from).catch(() => undefined);
    return c.json(runner.progress(c.var.pipe.id) ?? null, 202);
  });
  // Takes a draft, so the editor can tell before the pipe is saved.
  routes.post('/starts', async (c) => {
    const draft = await parseBody(c, pipeDraftSchema);
    return c.json(possibleStarts(draft, store.findLastCompleteRun(c.var.pipe.id)));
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
