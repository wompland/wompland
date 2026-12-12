import { z } from 'zod';
import { describeValue } from './describe.ts';
import { errorMessage } from './errors.ts';
import type { Value } from './formats/index.ts';
import type { Block, Step } from './pipe.ts';
import type { AnyValuePort, PortName, PortType, Ports } from './ports.ts';
import type { ItemProgress } from './run.ts';
import { transformerById } from './transformers/index.ts';
import type { RunContext, Transformer, TransformerPorts } from './transformers/index.ts';

type Outputs = Record<PortName, Value>;

/** A map block runs its step on this many list items at once. */
const MAP_CONCURRENCY = 8;

const ANY_VALUE: AnyValuePort = { format: 'any', list: false };

/** Throws when the block's step config is invalid or its step cannot be mapped. */
export function blockPorts(block: Block): Ports {
  switch (block.type) {
    case 'source':
      return {
        inputs: {},
        outputs: { out: { format: block.value.format, list: block.value.list } },
      };
    case 'transform':
      return stepPorts(resolveStep(block.step));
    case 'map':
      return mapPorts(mappedPorts(resolveStep(block.step)));
    case 'publish':
      return { inputs: { in: ANY_VALUE }, outputs: {} };
  }
}

export interface BlockRun {
  outputs: Outputs;
  warnings: string[];
}

/** Follows a map block through its list. */
export interface BlockWatcher {
  /** Told before the first item and after each one. */
  onItems(items: ItemProgress): void;
  /** Told what became of each item, in words. */
  onLog(text: string): void;
}

/** Runs one block on inputs already converted to its input port types. */
export async function runBlock(
  block: Block,
  inputs: Outputs,
  context: RunContext,
  watcher: BlockWatcher,
): Promise<BlockRun> {
  switch (block.type) {
    case 'source':
      return { outputs: { out: block.value }, warnings: [] };
    case 'transform': {
      const step = resolveStep(block.step);
      return { outputs: await step.transformer.run(inputs, step.config, context), warnings: [] };
    }
    case 'map':
      return runMap(resolveStep(block.step), inputs, context, watcher);
    case 'publish':
      return { outputs: inputs, warnings: [] };
  }
}

interface ResolvedStep {
  id: Step['transformer'];
  transformer: Transformer<unknown>;
  config: unknown;
}

function resolveStep(step: Step): ResolvedStep {
  const transformer = transformerById(step.transformer);
  const parsed = transformer.configSchema.safeParse(step.config);
  if (!parsed.success) {
    throw new Error(`Invalid ${step.transformer} config: ${z.prettifyError(parsed.error)}`);
  }
  return { id: step.transformer, transformer, config: parsed.data };
}

function stepPorts(step: ResolvedStep): TransformerPorts {
  return step.transformer.ports(step.config);
}

interface MappedPorts {
  inputName: PortName;
  input: PortType;
  outputName: PortName;
  output: PortType;
}

function mappedPorts(step: ResolvedStep): MappedPorts {
  const ports = stepPorts(step);
  const inputs = Object.entries(ports.inputs);
  const outputs = Object.entries(ports.outputs);
  const [input] = inputs;
  const [output] = outputs;
  if (
    inputs.length !== 1 ||
    outputs.length !== 1 ||
    !input ||
    !output ||
    input[1].list ||
    output[1].list
  ) {
    throw new Error(
      `${step.id} cannot be mapped: a map step needs one single-value input and one single-value output`,
    );
  }
  return { inputName: input[0], input: input[1], outputName: output[0], output: output[1] };
}

function mapPorts(mapped: MappedPorts): Ports {
  return {
    inputs: { in: { ...mapped.input, list: true } },
    outputs: { out: { ...mapped.output, list: true } },
  };
}

async function runMap(
  step: ResolvedStep,
  inputs: Outputs,
  context: RunContext,
  watcher: BlockWatcher,
): Promise<BlockRun> {
  const mapped = mappedPorts(step);
  const items = listItems(inputs.in);
  const progress = { total: items.length, done: 0, dropped: 0 };
  watcher.onItems({ ...progress });
  const settled = await mapConcurrently(items, context.signal, async (item) => {
    try {
      const output = await runMapItem(step, mapped, item, context);
      watcher.onLog(`${describeValue(item)} → ${describeValue(output)}`);
      return output;
    } catch (error) {
      if (!context.signal.aborted) {
        progress.dropped += 1;
        watcher.onLog(`${describeValue(item)} dropped: ${errorMessage(error)}`);
      }
      throw error;
    } finally {
      // An item under way when the run is cut short fails because of that, and was not got through.
      if (!context.signal.aborted) {
        progress.done += 1;
        watcher.onItems({ ...progress });
      }
    }
  });
  if (progress.done < progress.total) {
    throw new Error(
      `Got through ${progress.done} of ${progress.total} items before the run was cut short`,
    );
  }
  const data = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value.data] : [],
  );
  const warnings = settled.flatMap((result, index) =>
    result.status === 'rejected'
      ? [`Item ${index + 1} dropped: ${errorMessage(result.reason)}`]
      : [],
  );
  const out = { format: mapped.output.format, list: true, data } as Value;
  return { outputs: { out }, warnings };
}

async function runMapItem(
  step: ResolvedStep,
  mapped: MappedPorts,
  item: Value,
  context: RunContext,
): Promise<Value> {
  const outputs = await step.transformer.run({ [mapped.inputName]: item }, step.config, context);
  const output = outputs[mapped.outputName];
  if (output === undefined) throw new Error(`${step.id} gave no "${mapped.outputName}" output`);
  return output;
}

function listItems(value: Value | undefined): Value[] {
  if (value === undefined || !value.list)
    throw new Error('A map block needs a list on its "in" port');
  return (value.data as unknown[]).map(
    (data) => ({ format: value.format, list: false, data }) as Value,
  );
}

/** Starts no more items once `signal` aborts, which leaves holes in the results. */
async function mapConcurrently<T, R>(
  items: T[],
  signal: AbortSignal,
  work: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array<PromiseSettledResult<R>>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length && !signal.aborted) {
      const index = next++;
      const settled = await Promise.allSettled([work(items[index] as T)]);
      results[index] = settled[0];
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAP_CONCURRENCY, items.length) }, worker));
  return results;
}
