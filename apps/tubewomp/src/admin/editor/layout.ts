import { Graph, layout } from '@dagrejs/dagre';
import type { GraphLabel, NodeLabel } from '@dagrejs/dagre';
import type { Edge as FlowEdge } from '@xyflow/react';
import type { BlockNode } from './graph.ts';

const FALLBACK_SIZE = { width: 224, height: 140 };

/** The same blocks, placed top to bottom in the order values flow through them. */
export function tidyLayout(nodes: BlockNode[], edges: FlowEdge[]): BlockNode[] {
  const graph = new Graph<GraphLabel, NodeLabel>();
  graph.setGraph({ rankdir: 'TB', nodesep: 48, ranksep: 64 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const node of nodes) graph.setNode(node.id, sizeOf(node));
  for (const edge of edges) graph.setEdge(edge.source, edge.target);
  layout(graph);
  return nodes.map((node) => ({ ...node, position: topLeftOf(graph.node(node.id)) }));
}

function sizeOf(node: BlockNode) {
  return {
    width: node.measured?.width ?? FALLBACK_SIZE.width,
    height: node.measured?.height ?? FALLBACK_SIZE.height,
  };
}

/** Dagre places node centres; React Flow positions are top-left corners. */
function topLeftOf(placed: NodeLabel) {
  if (placed.x === undefined || placed.y === undefined) {
    throw new Error('The layout left a block without a position');
  }
  return {
    x: Math.round(placed.x - placed.width / 2),
    y: Math.round(placed.y - placed.height / 2),
  };
}
