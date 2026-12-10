import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { analyzePipe } from '../core/analyze.ts';
import { pipeDraftSchema } from '../core/pipe.ts';
import { transformerById, transformerIds } from '../core/transformers/index.ts';
import type { Runner } from './runner.ts';
import type { Store } from './store.ts';

const runQuerySchema = z.object({ all: z.stringbool().default(false) });
const runsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export function apiRoutes(store: Store, runner: Runner): Hono {
  return new Hono()
    .get('/transformers', (c) => c.json(transformerIds.map(describeTransformer)))
    .get('/pipes', (c) =>
      c.json(
        store
          .listPipes()
          .map((pipe) => ({ ...pipe, lastRun: store.listRuns(pipe.id, 1)[0] ?? null })),
      ),
    )
    .post('/pipes', async (c) => c.json(store.createPipe(await parseBody(c, pipeDraftSchema)), 201))
    .get('/pipes/:id', (c) => c.json(store.getPipe(c.req.param('id'))))
    .put('/pipes/:id', async (c) => {
      const draft = await parseBody(c, pipeDraftSchema);
      return c.json(store.updatePipe({ id: c.req.param('id'), ...draft }));
    })
    .delete('/pipes/:id', (c) => {
      store.deletePipe(c.req.param('id'));
      return c.body(null, 204);
    })
    .post('/pipes/:id/runs', async (c) => {
      const id = c.req.param('id');
      store.getPipe(id);
      const { all } = runQuerySchema.parse(c.req.query());
      return c.json(await runner.request(id, all ? 'run-all' : 'manual'));
    })
    .get('/pipes/:id/runs', (c) => {
      const id = c.req.param('id');
      store.getPipe(id);
      const { limit } = runsQuerySchema.parse(c.req.query());
      return c.json(store.listRuns(id, limit));
    })
    .post('/analyze', async (c) => c.json(analyzePipe(await parseBody(c, pipeDraftSchema))));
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
