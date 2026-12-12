import { z } from 'zod';
import { valueSchema } from './formats/index.ts';
import type { Value } from './formats/index.ts';
import type { PortName } from './ports.ts';
import { transformerIds } from './transformers/index.ts';
import type { TransformerId } from './transformers/index.ts';

export type PipeId = string;
export type BlockId = string;
export type EdgeId = string;
/** The last part of a published URL, `/p/<username>/<slug>`. Unique among one owner's pipes. */
export type Slug = string;

export interface XY {
  x: number;
  y: number;
}

/** A transformer chosen by a block, with that block's config. */
export interface Step {
  transformer: TransformerId;
  config: unknown; // parsed by the transformer's schema when the pipe is analyzed
}

/** A step block whose output is unchanged since the last comparable run can stop the pipe. */
interface StepBlock {
  id: BlockId;
  step: Step;
  stopWhenUnchanged: boolean;
  position: XY;
}

export type Block =
  | { id: BlockId; type: 'source'; value: Value; position: XY }
  | ({ type: 'transform' } & StepBlock)
  | ({ type: 'map' } & StepBlock)
  | { id: BlockId; type: 'publish'; slug: Slug; position: XY };

export type BlockType = Block['type'];

export interface Edge {
  id: EdgeId;
  from: { block: BlockId; port: PortName };
  to: { block: BlockId; port: PortName };
}

export type Trigger =
  { type: 'schedule'; everyMinutes: number } | { type: 'request'; maxAgeSeconds: number };

export interface Pipe {
  id: PipeId;
  name: string;
  blocks: Block[];
  edges: Edge[];
  triggers: Trigger[];
}

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const positionSchema = z.object({ x: z.number(), y: z.number() });
const stepSchema = z.object({ transformer: z.enum(transformerIds), config: z.unknown() });
const idSchema = z.string().min(1);

export const blockSchema: z.ZodType<Block, unknown> = z.discriminatedUnion('type', [
  z.object({
    id: idSchema,
    type: z.literal('source'),
    value: valueSchema,
    position: positionSchema,
  }),
  z.object({
    id: idSchema,
    type: z.literal('transform'),
    step: stepSchema,
    stopWhenUnchanged: z.boolean().default(false),
    position: positionSchema,
  }),
  z.object({
    id: idSchema,
    type: z.literal('map'),
    step: stepSchema,
    stopWhenUnchanged: z.boolean().default(false),
    position: positionSchema,
  }),
  z.object({
    id: idSchema,
    type: z.literal('publish'),
    slug: z.string().regex(SLUG_PATTERN, 'Use lowercase letters, digits, ".", "_" and "-"'),
    position: positionSchema,
  }),
]);

const endpointSchema = z.object({ block: idSchema, port: idSchema });

export const edgeSchema: z.ZodType<Edge> = z.object({
  id: idSchema,
  from: endpointSchema,
  to: endpointSchema,
});

export const triggerSchema: z.ZodType<Trigger> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('schedule'), everyMinutes: z.number().int().min(1) }),
  z.object({ type: z.literal('request'), maxAgeSeconds: z.number().int().min(0) }),
]);

/** Everything about a pipe that its author edits. */
export const pipeDraftSchema = z.object({
  name: z.string().trim().min(1),
  blocks: z.array(blockSchema),
  edges: z.array(edgeSchema),
  triggers: z.array(triggerSchema),
});
export type PipeDraft = Omit<Pipe, 'id'>;

export function publishSlugs(pipe: PipeDraft): Slug[] {
  return pipe.blocks.flatMap((block) => (block.type === 'publish' ? [block.slug] : []));
}
