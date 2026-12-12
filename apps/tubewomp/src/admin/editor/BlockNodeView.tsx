import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { useEffect } from 'react';
import type { Block } from '../../core/pipe.ts';
import { describePort } from '../../core/ports.ts';
import type { InputPortType, PortType } from '../../core/ports.ts';
import { ItemsBar, StatusBadge } from '../components/RunStatus.tsx';
import { useEditor } from './EditorContext.ts';
import type { EditorState } from './EditorContext.ts';
import { BLOCK_LABELS } from './graph.ts';
import type { BlockNode } from './graph.ts';

export function BlockNodeView({ id, data, selected }: NodeProps<BlockNode>) {
  const editor = useEditor();
  const ports = editor.ports[id];
  const progress = editor.progress?.[id];
  const status = editor.progress === undefined ? editor.results[id]?.status : progress?.status;
  const items = progress !== undefined && 'items' in progress ? progress.items : undefined;
  const issueCount = editor.issues.filter((issue) => issue.block === id).length;
  const updateNodeInternals = useUpdateNodeInternals();
  const portKey = JSON.stringify(ports ?? null);
  useEffect(() => updateNodeInternals(id), [id, portKey, updateNodeInternals]);

  return (
    <div
      className={`w-56 border-2 bg-base-100 ${selected ? 'border-primary outline-2 outline-primary' : 'border-base-content'}`}
    >
      <PortRow ports={ports?.inputs ?? {}} side="input" />
      <div className="flex items-center justify-between gap-2 border-b-2 border-base-content bg-base-200 px-2 py-1">
        <span className="caps-label">{BLOCK_LABELS[data.block.type]}</span>
        {status && <StatusBadge status={status} />}
      </div>
      <div className="px-2 pt-1 font-semibold">{blockTitle(data.block, editor)}</div>
      <div className="px-2 pb-1 font-mono text-label text-[var(--muted)]">{id}</div>
      {items && (
        <div className="px-2 pb-1">
          <ItemsBar items={items} />
        </div>
      )}
      {issueCount > 0 && (
        <div className="px-2 pb-1 text-label text-error">
          {issueCount} issue{issueCount > 1 ? 's' : ''}
        </div>
      )}
      <PortRow ports={ports?.outputs ?? {}} side="output" />
    </div>
  );
}

/** Inputs sit on the top edge and outputs on the bottom edge, so values flow down. */
function PortRow({
  ports,
  side,
}: {
  ports: Record<string, InputPortType | PortType>;
  side: 'input' | 'output';
}) {
  const entries = Object.entries(ports);
  if (entries.length === 0) return null;
  const edge = side === 'input' ? 'border-b-2' : 'border-t-2';
  return (
    <div className={`flex justify-around gap-2 ${edge} border-base-content py-1`}>
      {entries.map(([name, port]) => (
        <div key={name} className="relative px-2 text-center font-mono text-label">
          <Handle
            id={name}
            type={side === 'input' ? 'target' : 'source'}
            position={side === 'input' ? Position.Top : Position.Bottom}
            style={side === 'input' ? { top: -6 } : { bottom: -6 }}
            aria-label={`${side} ${name}: ${describePort(port)}`}
          />
          {name}: {describePort(port)}
        </div>
      ))}
    </div>
  );
}

function blockTitle(block: Block, editor: EditorState): string {
  switch (block.type) {
    case 'source':
      return block.value.format === 'url' && !block.value.list
        ? hostOf(block.value.data)
        : `${block.value.format} value`;
    case 'transform':
    case 'map':
      return editor.transformers[block.step.transformer]?.label ?? block.step.transformer;
    case 'publish':
      return block.slug;
  }
}

function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}
