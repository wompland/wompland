import type { Connection, Edge as FlowEdge, Node } from '@xyflow/react';
import type { Url } from '@wompland/domain';
import type { Block, BlockType, Pipe, PipeDraft, Trigger } from '../../core/pipe.ts';
import { canConnect, mappedPorts } from '../../core/ports.ts';
import type { Ports } from '../../core/ports.ts';
import type { TransformerId } from '../../core/transformers/index.ts';
import type { TransformerInfo } from '../api.ts';

export type BlockNode = Node<{ block: Block }, 'block'>;

export function toNodes(pipe: Pipe): BlockNode[] {
  return pipe.blocks.map((block) => ({
    id: block.id,
    type: 'block',
    position: block.position,
    data: { block },
  }));
}

export function toFlowEdges(pipe: Pipe): FlowEdge[] {
  return pipe.edges.map((edge) => ({
    id: edge.id,
    source: edge.from.block,
    sourceHandle: edge.from.port,
    target: edge.to.block,
    targetHandle: edge.to.port,
  }));
}

export interface EditorGraph {
  name: string;
  nodes: BlockNode[];
  edges: FlowEdge[];
  triggers: Trigger[];
}

export function toDraft(graph: EditorGraph): PipeDraft {
  return {
    name: graph.name,
    blocks: graph.nodes.map((node) => ({ ...node.data.block, position: roundedPosition(node) })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      from: { block: edge.source, port: edge.sourceHandle ?? '' },
      to: { block: edge.target, port: edge.targetHandle ?? '' },
    })),
    triggers: graph.triggers,
  };
}

function roundedPosition(node: BlockNode) {
  return { x: Math.round(node.position.x), y: Math.round(node.position.y) };
}

export type NewBlock =
  | { type: 'source' }
  | { type: 'publish' }
  | { type: 'transform' | 'map'; transformer: TransformerInfo };

/** A block of the chosen kind with default settings, placed below the lowest block. */
export function newBlockNode(kind: NewBlock, existing: BlockNode[]): BlockNode {
  const id = uniqueId(
    kind.type === 'transform' || kind.type === 'map' ? kind.transformer.id : kind.type,
    existing,
  );
  const position = belowLowest(existing);
  return { id, type: 'block', position, data: { block: defaultBlock(id, kind, position) } };
}

function belowLowest(existing: BlockNode[]): Block['position'] {
  const lowest = existing.reduce<BlockNode | undefined>(
    (low, node) => (low && low.position.y >= node.position.y ? low : node),
    undefined,
  );
  if (!lowest) return { x: 0, y: 0 };
  const height = lowest.measured?.height ?? 140;
  return { x: lowest.position.x, y: lowest.position.y + height + 64 };
}

function defaultBlock(id: string, kind: NewBlock, position: Block['position']): Block {
  switch (kind.type) {
    case 'source':
      return {
        id,
        type: 'source',
        value: { format: 'url', list: false, data: 'https://example.com/' as Url },
        position,
      };
    case 'publish':
      return { id, type: 'publish', slug: id, position };
    default:
      return {
        id,
        type: kind.type,
        step: stepFor(kind.transformer),
        stopWhenUnchanged: false,
        position,
      };
  }
}

export function stepFor(transformer: TransformerInfo): {
  transformer: TransformerId;
  config: unknown;
} {
  return { transformer: transformer.id, config: transformer.defaultConfig };
}

function uniqueId(base: string, existing: BlockNode[]): string {
  const taken = new Set(existing.map((node) => node.id));
  let count = 1;
  while (taken.has(`${base}-${count}`)) count++;
  return `${base}-${count}`;
}

export function isMappable(transformer: TransformerInfo): boolean {
  return mappedPorts(transformer.ports) !== undefined;
}

export const BLOCK_LABELS: Record<BlockType, string> = {
  source: 'Source',
  transform: 'Transform',
  map: 'Map',
  publish: 'Publish',
};

/** The editor's half of the edge rule: typed ports that fit, and one edge per input. */
export function isAllowedEdge(
  connection: FlowEdge | Connection,
  ports: Record<string, Ports>,
  edges: FlowEdge[],
): boolean {
  const output = ports[connection.source]?.outputs[connection.sourceHandle ?? ''];
  const input = ports[connection.target]?.inputs[connection.targetHandle ?? ''];
  const inputTaken = edges.some(
    (edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle,
  );
  return (
    output !== undefined &&
    input !== undefined &&
    !inputTaken &&
    connection.source !== connection.target &&
    canConnect(output, input)
  );
}
