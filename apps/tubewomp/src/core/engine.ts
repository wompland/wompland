import { planPipe } from './analyze.ts';
import { runBlock } from './blocks.ts';
import { describeValue } from './describe.ts';
import { errorMessage } from './errors.ts';
import { fingerprintOf } from './fingerprint.ts';
import type { Fingerprint } from './fingerprint.ts';
import { convertItem } from './formats/index.ts';
import type { FormatId, Value } from './formats/index.ts';
import type { Block, BlockId, PipeDraft } from './pipe.ts';
import type { InputPortType, PortName, Ports } from './ports.ts';
import type { BlockProgress, BlockResult, BlockStatus } from './run.ts';
import type { RunContext } from './transformers/index.ts';

export type BlockResults = Record<BlockId, BlockResult>;

/** The fingerprint each block gave in the previous comparable run. */
export type PreviousFingerprints = Record<BlockId, Fingerprint>;

/** Follows a run as it happens. */
export interface RunWatcher {
  /** Told each time a block starts, gets through an item of its list, or ends. */
  onProgress(block: BlockId, progress: BlockProgress): void;
  /** Told what happened, in words. */
  onLog(text: string): void;
}

const UNWATCHED: RunWatcher = { onProgress: () => undefined, onLog: () => undefined };

/**
 * Runs every block in topological order and records each block's result. A
 * block whose upstream failed is skipped. A block that stops when unchanged
 * and gives the outputs it gave before, per `previous`, is unchanged, and
 * every block downstream of it is halted. Throws PipeInvalidError before
 * running anything if the pipe is invalid. Once the context's signal aborts,
 * the running block fails and the rest are skipped.
 */
export async function runPipe(
  pipe: PipeDraft,
  context: RunContext,
  previous: PreviousFingerprints,
  watcher: RunWatcher = UNWATCHED,
): Promise<BlockResults> {
  const plan = planPipe(pipe);
  const results: BlockResults = {};
  for (const id of plan.order) {
    const block = pipe.blocks.find((candidate) => candidate.id === id)!;
    const state = { pipe, ports: plan.ports[id]!, results, context, watcher };
    const result = withStop(block, await runInPipe(block, state), previous[id]);
    results[id] = result;
    watcher.onProgress(id, { status: result.status });
    watcher.onLog(`${id}: ${describeResult(result)}`);
  }
  return results;
}

interface PipeState {
  pipe: PipeDraft;
  ports: Ports;
  results: BlockResults;
  context: RunContext;
  watcher: RunWatcher;
}

function describeResult(result: BlockResult): string {
  if (result.status === 'failed') return `failed: ${result.error}`;
  if (result.status === 'skipped' || result.status === 'halted') return result.status;
  const outputs = Object.values(result.outputs).map(describeValue).join(', ');
  return outputs === '' ? result.status : `${result.status}: ${outputs}`;
}

/** What an upstream block's status means for the blocks after it. */
const DOWNSTREAM: Record<BlockStatus, 'run' | 'skipped' | 'halted'> = {
  succeeded: 'run',
  unchanged: 'halted',
  halted: 'halted',
  failed: 'skipped',
  skipped: 'skipped',
};

/** A failed upstream outweighs an unchanged one: the block is skipped, not halted. */
function downstreamOf(statuses: BlockStatus[]): 'run' | 'skipped' | 'halted' {
  const outcomes = statuses.map((status) => DOWNSTREAM[status]);
  if (outcomes.includes('skipped')) return 'skipped';
  if (outcomes.includes('halted')) return 'halted';
  return 'run';
}

function withStop(
  block: Block,
  result: BlockResult,
  previous: Fingerprint | undefined,
): BlockResult {
  const stops = 'stopWhenUnchanged' in block && block.stopWhenUnchanged;
  if (!stops || result.status !== 'succeeded' || result.fingerprint !== previous) return result;
  return { ...result, status: 'unchanged' };
}

async function runInPipe(block: Block, state: PipeState): Promise<BlockResult> {
  const incoming = state.pipe.edges.filter((edge) => edge.to.block === block.id);
  const upstream = downstreamOf(
    incoming.map((edge) => state.results[edge.from.block]?.status ?? 'skipped'),
  );
  if (upstream !== 'run') return { status: upstream };
  if (state.context.signal.aborted) return { status: 'skipped' };
  const { watcher } = state;
  watcher.onProgress(block.id, { status: 'running' });
  watcher.onLog(`${block.id}: started`);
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
    const { outputs, warnings } = await runBlock(block, inputs, state.context, {
      onItems: (items) => watcher.onProgress(block.id, { status: 'running', items }),
      onLog: (text) => watcher.onLog(`${block.id}: ${text}`),
    });
    const fingerprint = fingerprintOf(outputs);
    return warnings.length > 0
      ? { status: 'succeeded', outputs, fingerprint, warnings }
      : { status: 'succeeded', outputs, fingerprint };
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
