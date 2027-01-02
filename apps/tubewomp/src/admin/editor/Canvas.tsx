import { Background, Controls, ReactFlow, useReactFlow } from '@xyflow/react';
import type {
  Connection,
  DefaultEdgeOptions,
  Edge as FlowEdge,
  FitViewOptions,
  NodeTypes,
} from '@xyflow/react';
import { useEffect, useRef } from 'react';
import type { PipeAnalysis } from '../../core/analyze.ts';
import { BlockNodeView } from './BlockNodeView.tsx';
import { isAllowedEdge } from './graph.ts';
import type { DraftState } from './useDraft.ts';

const NODE_TYPES: NodeTypes = { block: BlockNodeView };
const FIT_OPTIONS: FitViewOptions = { maxZoom: 1 };
/** Low enough to fit a whole pipe on a phone. */
const MIN_ZOOM = 0.2;
const EDGE_OPTIONS: DefaultEdgeOptions = { type: 'smoothstep', style: { strokeWidth: 2 } };

/** The pipe's blocks and edges. An edge with an issue is drawn as an error. */
export function Canvas({ pipe, analysis }: { pipe: DraftState; analysis: PipeAnalysis }) {
  const badEdges = new Set(analysis.issues.flatMap((issue) => (issue.edge ? [issue.edge] : [])));
  const shownEdges = pipe.edges.map((edge) =>
    badEdges.has(edge.id) ? { ...edge, style: { stroke: 'var(--color-error)' } } : edge,
  );
  useFitOncePortsArrive(Object.keys(analysis.ports).length > 0);

  function isValidConnection(connection: FlowEdge | Connection): boolean {
    return isAllowedEdge(connection, analysis.ports, pipe.edges);
  }

  return (
    <ReactFlow
      className="[&_.react-flow\_\_attribution]:text-label!"
      nodes={pipe.nodes}
      edges={shownEdges}
      nodeTypes={NODE_TYPES}
      defaultEdgeOptions={EDGE_OPTIONS}
      onNodesChange={pipe.onNodesChange}
      onEdgesChange={pipe.onEdgesChange}
      onConnect={pipe.connect}
      isValidConnection={isValidConnection}
      minZoom={MIN_ZOOM}
      fitView
      fitViewOptions={FIT_OPTIONS}
    >
      <Background />
      <Controls fitViewOptions={FIT_OPTIONS} />
    </ReactFlow>
  );
}

/** Returns a function that fits the whole pipe in view once what changed has rendered. */
export function useFitAfterRender(): () => void {
  const { fitView } = useReactFlow();
  return () => {
    // Two frames: one for the blocks to render, one for React Flow to measure them.
    requestAnimationFrame(() => requestAnimationFrame(() => void fitView(FIT_OPTIONS)));
  };
}

/** Blocks grow when their ports arrive from the server, which makes the first fit stale. */
function useFitOncePortsArrive(portsArrived: boolean): void {
  const fitAfterRender = useFitAfterRender();
  const fitted = useRef(false);
  useEffect(() => {
    if (!portsArrived || fitted.current) return;
    fitted.current = true;
    fitAfterRender();
  });
}
