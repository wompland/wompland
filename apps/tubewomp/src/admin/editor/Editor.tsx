import {
  Background,
  Controls,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import type {
  Connection,
  DefaultEdgeOptions,
  Edge as FlowEdge,
  FitViewOptions,
  NodeTypes,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Block, Pipe, Trigger } from '../../core/pipe.ts';
import { canConnect } from '../../core/ports.ts';
import type { Ports } from '../../core/ports.ts';
import type { Run } from '../../core/run.ts';
import { api } from '../api.ts';
import type { TransformerInfo } from '../api.ts';
import { RunProgressText, StopButton } from '../components/RunStatus.tsx';
import { href } from '../router.ts';
import { useRun } from '../useRun.ts';
import { BlockNodeView } from './BlockNodeView.tsx';
import { BlockPanel } from './BlockPanel.tsx';
import { EditorContext } from './EditorContext.ts';
import type { EditorState } from './EditorContext.ts';
import { newBlockNode, toDraft, toFlowEdges, toNodes } from './graph.ts';
import type { BlockNode, NewBlock } from './graph.ts';
import { tidyLayout } from './layout.ts';
import { PipeSidebar } from './PipeSidebar.tsx';
import { RunLogPanel } from './RunLogPanel.tsx';
import { useAnalysis } from './useAnalysis.ts';

const NODE_TYPES: NodeTypes = { block: BlockNodeView };
const FIT_OPTIONS: FitViewOptions = { maxZoom: 1 };
/** Low enough to fit a whole pipe on a phone. */
const MIN_ZOOM = 0.2;
const EDGE_OPTIONS: DefaultEdgeOptions = { type: 'smoothstep', style: { strokeWidth: 2 } };

interface EditorProps {
  pipe: Pipe;
  lastRun: Run | undefined;
  transformers: TransformerInfo[];
}

export function Editor({ pipe, lastRun: initialRun, transformers }: EditorProps) {
  const [name, setName] = useState(pipe.name);
  const [triggers, setTriggers] = useState<Trigger[]>(pipe.triggers);
  const [nodes, setNodes, onNodesChange] = useNodesState<BlockNode>(toNodes(pipe));
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(toFlowEdges(pipe));
  const [lastRun, setLastRun] = useState(initialRun);
  const [saved, setSaved] = useState(() =>
    JSON.stringify(toDraft({ name, nodes, edges, triggers })),
  );
  const [saving, setSaving] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  const draft = useMemo(
    () => toDraft({ name, nodes, edges, triggers }),
    [name, nodes, edges, triggers],
  );
  const { progress, start } = useRun(pipe.id, (end) => {
    if (end instanceof Error) {
      setMessage({ text: `Could not run: ${end.message}`, error: true });
      return;
    }
    setLastRun(end);
    setMessage({ text: runSummary(end), error: end.status !== 'succeeded' });
  });
  const busy = saving || progress !== undefined;
  const dirty = JSON.stringify(draft) !== saved;
  const analysis = useAnalysis(draft);
  const editorState: EditorState = useMemo(
    () => ({
      ports: analysis.ports,
      results: lastRun?.blocks ?? {},
      progress: progress?.blocks,
      issues: analysis.issues,
      transformers: Object.fromEntries(
        transformers.map((transformer) => [transformer.id, transformer]),
      ),
    }),
    [analysis, lastRun, progress, transformers],
  );
  const badEdges = new Set(analysis.issues.flatMap((issue) => (issue.edge ? [issue.edge] : [])));
  const shownEdges = edges.map((edge) =>
    badEdges.has(edge.id) ? { ...edge, style: { stroke: 'var(--color-error)' } } : edge,
  );
  const selected = nodes.find((node) => node.selected);
  const { fitView } = useReactFlow();
  const fittedToPorts = useRef(false);
  const portsArrived = Object.keys(analysis.ports).length > 0;

  function fitAfterRender() {
    // Two frames: one for the blocks to render, one for React Flow to measure them.
    requestAnimationFrame(() => requestAnimationFrame(() => void fitView(FIT_OPTIONS)));
  }

  // Blocks grow when their ports arrive from the server, which makes the first fit stale.
  useEffect(() => {
    if (!portsArrived || fittedToPorts.current) return;
    fittedToPorts.current = true;
    fitAfterRender();
  });

  function tidy() {
    setNodes((current) => tidyLayout(current, edges));
    fitAfterRender();
  }

  function isValidConnection(connection: FlowEdge | Connection): boolean {
    return isAllowedEdge(connection, analysis.ports, edges);
  }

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

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      await api.updatePipe(pipe.id, draft);
      setSaved(JSON.stringify(draft));
      setMessage({ text: 'Saved.', error: false });
      return true;
    } catch (error) {
      setMessage({ text: `Could not save: ${String(error)}`, error: true });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function run(all: boolean) {
    if (dirty && !(await save())) return;
    setMessage(undefined);
    setLogOpen(true);
    await start(all);
  }

  return (
    <EditorContext.Provider value={editorState}>
      <div className="flex flex-wrap items-center gap-3 border-b-2 border-base-content px-4 py-2">
        <input
          aria-label="Pipe name"
          className="input input-sm w-full font-semibold md:w-72"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-sm btn-outline border-base-content"
          disabled={!dirty || busy}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={() => void run(false)}
        >
          {progress ? 'Running…' : 'Run'}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline border-base-content"
          title="Run every block, even after a block set to stop when unchanged, and look up every feed again"
          disabled={busy}
          onClick={() => void run(true)}
        >
          Run all
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline border-base-content"
          disabled={nodes.length === 0}
          onClick={tidy}
        >
          Tidy
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline border-base-content"
          aria-expanded={logOpen}
          onClick={() => setLogOpen(!logOpen)}
        >
          {logOpen ? 'Hide log' : 'Show log'}
        </button>
        <a className="link link-primary text-small" href={href({ page: 'runs', pipeId: pipe.id })}>
          Run history
        </a>
        {progress && (
          <>
            <StopButton pipeId={pipe.id} />
            <RunProgressText progress={progress} />
          </>
        )}
        {message && !progress && (
          <span className={`text-small ${message.error ? 'text-error' : 'text-success'}`}>
            {message.text}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <PipeSidebar
          transformers={transformers}
          triggers={triggers}
          issues={analysis.issues}
          onAdd={addBlock}
          onTriggersChange={setTriggers}
        />
        <div className="h-[50dvh] lg:h-auto lg:min-h-[600px] lg:flex-1" data-testid="canvas">
          <ReactFlow
            nodes={nodes}
            edges={shownEdges}
            nodeTypes={NODE_TYPES}
            defaultEdgeOptions={EDGE_OPTIONS}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={connect}
            isValidConnection={isValidConnection}
            minZoom={MIN_ZOOM}
            fitView
            fitViewOptions={FIT_OPTIONS}
          >
            <Background />
            <Controls fitViewOptions={FIT_OPTIONS} />
          </ReactFlow>
        </div>
        {selected && (
          <aside className="border-t-2 border-base-content p-4 lg:w-96 lg:overflow-y-auto lg:border-t-0 lg:border-l-2">
            <BlockPanel
              key={selected.id}
              block={selected.data.block}
              result={lastRun?.blocks[selected.id]}
              onChange={(block) => changeBlock(selected.id, block)}
              onDelete={() => deleteBlock(selected.id)}
            />
          </aside>
        )}
      </div>
      {logOpen && <RunLogPanel pipeId={pipe.id} running={progress !== undefined} />}
    </EditorContext.Provider>
  );
}

function runSummary(run: Run): string {
  if (run.status !== 'succeeded') {
    const errors = Object.entries(run.blocks).flatMap(([id, result]) =>
      result.status === 'failed' ? [`${id}: ${result.error}`] : [],
    );
    return [`Run ${run.status}`, ...(run.error ? [run.error] : []), ...errors].join('. ') + '.';
  }
  const unchanged = Object.entries(run.blocks).flatMap(([id, result]) =>
    result.status === 'unchanged' ? [id] : [],
  );
  const dropped = Object.values(run.blocks).reduce(
    (total, result) => total + ('warnings' in result ? (result.warnings?.length ?? 0) : 0),
    0,
  );
  const summary = `Run ${run.status}${dropped === 0 ? '' : `, ${dropped.toLocaleString()} dropped`}.`;
  if (unchanged.length === 0) return summary;
  return `${summary} Stopped after ${unchanged.join(', ')}: unchanged since the last run.`;
}

/** The editor's half of the edge rule: typed ports that fit, and one edge per input. */
function isAllowedEdge(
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
