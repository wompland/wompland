import { useEdgesState, useNodesState } from '@xyflow/react';
import type { Connection, Edge as FlowEdge, OnEdgesChange, OnNodesChange } from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { Block, Pipe, PipeDraft, Trigger } from '../../core/pipe.ts';
import { newBlockNode, toDraft, toFlowEdges, toNodes } from './graph.ts';
import type { BlockNode, EditorGraph, NewBlock } from './graph.ts';
import { tidyLayout } from './layout.ts';

/** The pipe as it stands in the editor, saved or not, and the ways to change it. */
export interface DraftState extends EditorGraph {
  draft: PipeDraft;
  setName: (name: string) => void;
  setTriggers: (triggers: Trigger[]) => void;
  onNodesChange: OnNodesChange<BlockNode>;
  onEdgesChange: OnEdgesChange<FlowEdge>;
  connect: (connection: Connection) => void;
  addBlock: (kind: NewBlock) => void;
  changeBlock: (id: string, block: Block) => void;
  deleteBlock: (id: string) => void;
  tidy: () => void;
}

export function useDraft(pipe: Pipe): DraftState {
  const [name, setName] = useState(pipe.name);
  const [triggers, setTriggers] = useState<Trigger[]>(pipe.triggers);
  const [nodes, setNodes, onNodesChange] = useNodesState<BlockNode>(toNodes(pipe));
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(toFlowEdges(pipe));
  const draft = useMemo(
    () => toDraft({ name, nodes, edges, triggers }),
    [name, nodes, edges, triggers],
  );

  function connect(connection: Connection) {
    setEdges((current) => [...current, { ...connection, id: crypto.randomUUID() }]);
  }

  function addBlock(kind: NewBlock) {
    setNodes((current) => [
      ...current.map((node) => ({ ...node, selected: false })),
      { ...newBlockNode(kind, current), selected: true },
    ]);
  }

  function changeBlock(id: string, block: Block) {
    setNodes((current) =>
      current.map((node) => (node.id === id ? { ...node, data: { block } } : node)),
    );
  }

  function deleteBlock(id: string) {
    setNodes((current) => current.filter((node) => node.id !== id));
    setEdges((current) => current.filter((edge) => edge.source !== id && edge.target !== id));
  }

  function tidy() {
    setNodes((current) => tidyLayout(current, edges));
  }

  return {
    name,
    triggers,
    nodes,
    edges,
    draft,
    setName,
    setTriggers,
    onNodesChange,
    onEdgesChange,
    connect,
    addBlock,
    changeBlock,
    deleteBlock,
    tidy,
  };
}
