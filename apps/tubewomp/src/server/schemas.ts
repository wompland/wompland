import { z } from 'zod';
import { valueSchema } from '../core/formats/index.ts';
import { blockSchema, edgeSchema, triggerSchema } from '../core/pipe.ts';
import type { Pipe } from '../core/pipe.ts';
import type { BlockResult, Run } from '../core/run.ts';
import type { CachedResponse } from './http-cache.ts';
import type { Published } from './store.ts';

/** A TEXT column holding JSON that must match `schema`. */
function jsonColumn<T>(schema: z.ZodType<T, unknown>) {
  return z
    .string()
    .transform((text) => JSON.parse(text) as unknown)
    .pipe(schema);
}

export const pipeRowSchema: z.ZodType<Pipe, unknown> = z.object({
  id: z.string(),
  name: z.string(),
  blocks: jsonColumn(z.array(blockSchema)),
  edges: jsonColumn(z.array(edgeSchema)),
  triggers: jsonColumn(z.array(triggerSchema)),
});

const blockResultSchema: z.ZodType<BlockResult, unknown> = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('succeeded'),
    outputs: z.record(z.string(), valueSchema),
    warnings: z.array(z.string()).exactOptional(),
  }),
  z.object({ status: z.literal('failed'), error: z.string() }),
  z.object({ status: z.literal('skipped') }),
]);

const optionalText = z
  .string()
  .nullable()
  .transform((text) => text ?? undefined);

export const runRowSchema: z.ZodType<Run, unknown> = z
  .object({
    id: z.string(),
    pipe_id: z.string(),
    cause: z.enum(['manual', 'schedule', 'request']),
    status: z.enum(['queued', 'running', 'succeeded', 'failed']),
    started_at: optionalText,
    finished_at: optionalText,
    error: optionalText,
    blocks: jsonColumn(z.record(z.string(), blockResultSchema)),
  })
  .transform((row) => {
    const run: Run = {
      id: row.id,
      pipeId: row.pipe_id,
      cause: row.cause,
      status: row.status,
      blocks: row.blocks,
    };
    if (row.started_at !== undefined) run.startedAt = row.started_at;
    if (row.finished_at !== undefined) run.finishedAt = row.finished_at;
    if (row.error !== undefined) run.error = row.error;
    return run;
  });

export const publishedRowSchema: z.ZodType<Published, unknown> = z
  .object({
    slug: z.string(),
    pipe_id: z.string(),
    content_type: z.string(),
    body: z.string(),
    run_id: z.string(),
    updated_at: z.string(),
  })
  .transform((row) => ({
    slug: row.slug,
    pipeId: row.pipe_id,
    contentType: row.content_type,
    body: row.body,
    runId: row.run_id,
    updatedAt: row.updated_at,
  }));

export const cachedResponseRowSchema: z.ZodType<CachedResponse, unknown> = z
  .object({
    url: z.string(),
    final_url: z.string(),
    etag: optionalText,
    last_modified: optionalText,
    content_type: optionalText,
    body: z.string(),
    stored_at: z.string(),
  })
  .transform((row) => {
    const cached: CachedResponse = {
      url: row.url,
      finalUrl: row.final_url,
      body: row.body,
      storedAt: row.stored_at,
    };
    if (row.etag !== undefined) cached.etag = row.etag;
    if (row.last_modified !== undefined) cached.lastModified = row.last_modified;
    if (row.content_type !== undefined) cached.contentType = row.content_type;
    return cached;
  });
