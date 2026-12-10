import { blockPorts } from './blocks.ts';
import { errorMessage } from './errors.ts';
import type { Block, BlockId, Edge, EdgeId, PipeDraft } from './pipe.ts';
import { canConnect, describePort } from './ports.ts';
import type { Ports } from './ports.ts';

export interface PipeIssue {
  message: string;
  block?: BlockId;
  edge?: EdgeId;
}

export interface PipeAnalysis {
  /** Ports of every block whose config is valid. */
  ports: Record<BlockId, Ports>;
  /** Blocks in an order where every edge points forward. Empty when the pipe has a cycle. */
  order: BlockId[];
  issues: PipeIssue[];
}

export class PipeInvalidError extends Error {
  readonly issues: PipeIssue[];

  constructor(issues: PipeIssue[]) {
    super(`The pipe is invalid: ${issues.map((issue) => issue.message).join('; ')}`);
    this.issues = issues;
  }
}

export function analyzePipe(pipe: PipeDraft): PipeAnalysis {
  const { ports, issues: portIssues } = resolvePorts(pipe.blocks);
  const { order, issues: orderIssues } = topologicalOrder(pipe);
  const issues = [
    ...duplicateIds(pipe.blocks, 'block'),
    ...duplicateIds(pipe.edges, 'edge'),
    ...portIssues,
    ...pipe.edges.flatMap((edge) => edgeIssues(edge, pipe.blocks, ports)),
    ...inputIssues(pipe, ports),
    ...duplicateSlugs(pipe.blocks),
    ...orderIssues,
  ];
  return { ports, order, issues };
}

/** Analyzes the pipe and throws a PipeInvalidError if it has any issue. */
export function planPipe(pipe: PipeDraft): PipeAnalysis {
  const analysis = analyzePipe(pipe);
  if (analysis.issues.length > 0) throw new PipeInvalidError(analysis.issues);
  return analysis;
}

function resolvePorts(blocks: Block[]) {
  const ports: Record<BlockId, Ports> = {};
  const issues: PipeIssue[] = [];
  for (const block of blocks) {
    try {
      ports[block.id] = blockPorts(block);
    } catch (error) {
      issues.push({ message: errorMessage(error), block: block.id });
    }
  }
  return { ports, issues };
}

function duplicateIds(items: { id: string }[], kind: 'block' | 'edge'): PipeIssue[] {
  const seen = new Set<string>();
  const duplicates = items.filter((item) => seen.has(item.id) || !seen.add(item.id));
  return duplicates.map((item) => ({
    message: `Duplicate ${kind} id "${item.id}"`,
    [kind]: item.id,
  }));
}

function edgeIssues(edge: Edge, blocks: Block[], ports: Record<BlockId, Ports>): PipeIssue[] {
  const fromBlock = blocks.find((block) => block.id === edge.from.block);
  const toBlock = blocks.find((block) => block.id === edge.to.block);
  const dangling = [
    ...(fromBlock ? [] : [`starts at unknown block "${edge.from.block}"`]),
    ...(toBlock ? [] : [`ends at unknown block "${edge.to.block}"`]),
  ];
  if (dangling.length > 0) return [{ message: `Edge ${dangling.join(' and ')}`, edge: edge.id }];

  const fromPorts = ports[edge.from.block];
  const toPorts = ports[edge.to.block];
  if (!fromPorts || !toPorts) return []; // the block's own config issue explains it
  const output = fromPorts.outputs[edge.from.port];
  const input = toPorts.inputs[edge.to.port];
  if (!output)
    return [
      { message: `Block "${edge.from.block}" has no output "${edge.from.port}"`, edge: edge.id },
    ];
  if (!input)
    return [{ message: `Block "${edge.to.block}" has no input "${edge.to.port}"`, edge: edge.id }];
  if (canConnect(output, input)) return [];
  return [
    { message: `Cannot connect ${describePort(output)} to ${describePort(input)}`, edge: edge.id },
  ];
}

function inputIssues(pipe: PipeDraft, ports: Record<BlockId, Ports>): PipeIssue[] {
  return Object.entries(ports).flatMap(([blockId, blockPorts]) =>
    Object.keys(blockPorts.inputs).flatMap((port) => {
      const feeding = pipe.edges.filter(
        (edge) => edge.to.block === blockId && edge.to.port === port,
      );
      if (feeding.length === 1) return [];
      const problem = feeding.length === 0 ? 'is not connected' : `has ${feeding.length} edges`;
      return [{ message: `Input "${port}" of block "${blockId}" ${problem}`, block: blockId }];
    }),
  );
}

function duplicateSlugs(blocks: Block[]): PipeIssue[] {
  const seen = new Set<string>();
  return blocks.flatMap((block) => {
    if (block.type !== 'publish') return [];
    if (!seen.has(block.slug)) {
      seen.add(block.slug);
      return [];
    }
    return [{ message: `Slug "${block.slug}" is published twice`, block: block.id }];
  });
}

/** Kahn's algorithm. Blocks left over sit on a cycle. */
function topologicalOrder(pipe: PipeDraft): { order: BlockId[]; issues: PipeIssue[] } {
  const ids = new Set(pipe.blocks.map((block) => block.id));
  const edges = pipe.edges.filter((edge) => ids.has(edge.from.block) && ids.has(edge.to.block));
  const indegree = new Map([...ids].map((id) => [id, 0]));
  for (const edge of edges) indegree.set(edge.to.block, (indegree.get(edge.to.block) ?? 0) + 1);

  const ready = [...ids].filter((id) => indegree.get(id) === 0);
  const order: BlockId[] = [];
  for (let id = ready.shift(); id !== undefined; id = ready.shift()) {
    order.push(id);
    for (const edge of edges.filter((candidate) => candidate.from.block === id)) {
      const remaining = (indegree.get(edge.to.block) ?? 0) - 1;
      indegree.set(edge.to.block, remaining);
      if (remaining === 0) ready.push(edge.to.block);
    }
  }
  if (order.length === ids.size) return { order, issues: [] };
  const cycle = [...ids].filter((id) => !order.includes(id));
  return {
    order: [],
    issues: [{ message: `Blocks ${cycle.map((id) => `"${id}"`).join(', ')} form a cycle` }],
  };
}
