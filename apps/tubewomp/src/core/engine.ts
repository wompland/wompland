import { planPipe } from './analyze.ts';
import { runBlock } from './blocks.ts';
import { errorMessage } from './errors.ts';
import { convertItem } from './formats/index.ts';
import type { FormatId, Value } from './formats/index.ts';
import type { Block, BlockId, PipeDraft } from './pipe.ts';
import type { InputPortType, PortName, Ports } from './ports.ts';
import type { BlockResult } from './run.ts';
import type { RunContext } from './transformers/index.ts';

export type BlockResults = Record<BlockId, BlockResult>;

/**
 * Runs every block in topological order and records each block's result. A
 * block whose upstream did not succeed is skipped. Throws PipeInvalidError
 * before running anything if the pipe is invalid.
 */
export async function runPipe(pipe: PipeDraft, context: RunContext): Promise<BlockResults> {
  const plan = planPipe(pipe);
  const results: BlockResults = {};
  for (const id of plan.order) {
    const block = pipe.blocks.find((candidate) => candidate.id === id)!;
    results[id] = await runInPipe(block, { pipe, ports: plan.ports[id]!, results, context });
  }
  return results;
}

interface PipeState {
  pipe: PipeDraft;
  ports: Ports;
  results: BlockResults;
  context: RunContext;
}

async function runInPipe(block: Block, state: PipeState): Promise<BlockResult> {
  const incoming = state.pipe.edges.filter((edge) => edge.to.block === block.id);
  if (incoming.some((edge) => state.results[edge.from.block]?.status !== 'succeeded')) {
    return { status: 'skipped' };
  }
  try {
    const inputs = Object.fromEntries(
      incoming.map((edge) => {
        const upstream = state.results[edge.from.block] as Extract<
          BlockResult,
          { status: 'succeeded' }
        >;
        const value = upstream.outputs[edge.from.port];
        if (value === undefined)
          throw new Error(`Block "${edge.from.block}" gave no "${edge.from.port}" output`);
        return [edge.to.port, convertValue(value, state.ports.inputs[edge.to.port]!)];
      }),
    ) as Record<PortName, Value>;
    const { outputs, warnings } = await runBlock(block, inputs, state.context);
    return warnings.length > 0
      ? { status: 'succeeded', outputs, warnings }
      : { status: 'succeeded', outputs };
  } catch (error) {
    return { status: 'failed', error: errorMessage(error) };
  }
}

/** Re-expresses a value as the input port's format, e.g. an rss2 feed as an xml document. */
function convertValue(value: Value, port: InputPortType): Value {
  if (port.format === 'any' || port.format === value.format) return value;
  const to: FormatId = port.format;
  if (!value.list)
    return { format: to, list: false, data: convertItem(value.format, to, value.data) } as Value;
  const data = (value.data as unknown[]).map((item) => convertItem(value.format, to, item));
  return { format: to, list: true, data } as Value;
}
