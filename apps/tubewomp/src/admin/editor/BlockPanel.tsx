import { useState } from 'react';
import { formatIds, formats } from '../../core/formats/index.ts';
import type { FormatId, Value } from '../../core/formats/index.ts';
import type { Block } from '../../core/pipe.ts';
import type { BlockResult } from '../../core/run.ts';
import type { TransformerInfo } from '../api.ts';
import { ConfigForm } from './ConfigForm.tsx';
import { useEditor } from './EditorContext.ts';
import { BLOCK_LABELS, isMappable, stepFor } from './graph.ts';
import { PublishedLink } from '../PublishedLink.tsx';
import { ResultPreview } from './ValuePreview.tsx';

interface BlockPanelProps {
  block: Block;
  result: BlockResult | undefined;
  onChange: (block: Block) => void;
  onDelete: () => void;
  /** Whether the blocks that such a run leaves alone have results it can reuse. */
  canRunFromHere: boolean;
  busy: boolean;
  onRunFromHere: () => void;
}

export function BlockPanel({
  block,
  result,
  onChange,
  onDelete,
  canRunFromHere,
  busy,
  onRunFromHere,
}: BlockPanelProps) {
  const { issues } = useEditor();
  const blockIssues = issues.filter((issue) => issue.block === block.id);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-h3 font-bold tracking-tight">
          {BLOCK_LABELS[block.type]}{' '}
          <code className="font-mono text-small text-[var(--muted)]">{block.id}</code>
        </h2>
        <button type="button" className="btn btn-sm btn-outline btn-error" onClick={onDelete}>
          Delete
        </button>
      </div>
      {blockIssues.map((issue) => (
        <p key={issue.message} className="border-2 border-error p-2 text-small text-error">
          {issue.message}
        </p>
      ))}
      <BlockSettings block={block} onChange={onChange} />
      <section className="flex flex-col gap-1">
        <button
          type="button"
          className="btn btn-sm btn-outline self-start border-base-content"
          aria-describedby="run-from-here-help"
          disabled={!canRunFromHere || busy}
          onClick={() => onRunFromHere()}
        >
          Run from here
        </button>
        <span id="run-from-here-help" className="text-label text-[var(--muted)]">
          {canRunFromHere
            ? 'Runs this block and every block after it. The other blocks keep their results from the last full run.'
            : 'Not available: a block this run would reuse is new, was edited or has no result yet. Use Run, or run from that block, first.'}
        </span>
      </section>
      <section>
        <h3 className="caps-label mb-2 border-t-2 border-base-content pt-3">Last run</h3>
        <ResultPreview result={result} />
      </section>
    </div>
  );
}

function BlockSettings({ block, onChange }: { block: Block; onChange: (block: Block) => void }) {
  switch (block.type) {
    case 'source':
      return (
        <SourceSettings
          key={block.id}
          value={block.value}
          onChange={(value) => onChange({ ...block, value })}
        />
      );
    case 'transform':
    case 'map':
      return <StepSettings block={block} onChange={onChange} />;
    case 'publish':
      return (
        <label className="flex flex-col gap-1">
          <span className="caps-label">Slug</span>
          <input
            className="input input-sm w-full font-mono"
            value={block.slug}
            onChange={(event) => onChange({ ...block, slug: event.target.value })}
          />
          <PublishedLink className="link link-primary font-mono text-small" slug={block.slug} />
        </label>
      );
  }
}

function StepSettings({
  block,
  onChange,
}: {
  block: Extract<Block, { type: 'transform' | 'map' }>;
  onChange: (block: Block) => void;
}) {
  const { transformers } = useEditor();
  const choices = Object.values(transformers).filter(
    (transformer) => block.type === 'transform' || isMappable(transformer),
  );
  const transformer = transformers[block.step.transformer];
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="caps-label">Transformer</span>
        <select
          className="select select-sm w-full"
          value={block.step.transformer}
          onChange={(event) =>
            onChange({
              ...block,
              step: stepFor(transformers[event.target.value] as TransformerInfo),
            })
          }
        >
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>
        {transformer && (
          <span className="text-label text-[var(--muted)]">{transformer.description}</span>
        )}
      </label>
      {transformer && (
        <ConfigForm
          schema={transformer.configSchema}
          value={(block.step.config ?? {}) as Record<string, unknown>}
          onChange={(config) => onChange({ ...block, step: { ...block.step, config } })}
        />
      )}
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="checkbox checkbox-sm mt-0.5"
          checked={block.stopWhenUnchanged}
          onChange={(event) => onChange({ ...block, stopWhenUnchanged: event.target.checked })}
        />
        <span className="flex flex-col gap-1">
          <span className="text-small">Stop the pipe when this block's output hasn't changed</span>
          <span className="text-label text-[var(--muted)]">
            Runs skip the blocks after it, and the published result stays as it was. Run all and Run
            from here ignore this.
          </span>
        </span>
      </label>
    </>
  );
}

function SourceSettings({ value, onChange }: { value: Value; onChange: (value: Value) => void }) {
  const changeType = (format: FormatId, list: boolean) => onChange(emptyValue(format, list));
  return (
    <>
      <div className="flex items-end gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="caps-label">Format</span>
          <select
            className="select select-sm w-full"
            value={value.format}
            onChange={(event) => changeType(event.target.value as FormatId, value.list)}
          >
            {formatIds.map((format) => (
              <option key={format} value={format}>
                {formats[format].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-1">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={value.list}
            onChange={(event) => changeType(value.format, event.target.checked)}
          />
          <span className="caps-label">List</span>
        </label>
      </div>
      {value.format === 'url' && !value.list ? (
        <label className="flex flex-col gap-1">
          <span className="caps-label">URL</span>
          <input
            type="url"
            className="input input-sm w-full font-mono"
            value={value.data}
            onChange={(event) =>
              onChange({ ...value, data: event.target.value as typeof value.data })
            }
          />
        </label>
      ) : (
        <JsonData value={value} onChange={onChange} />
      )}
    </>
  );
}

function JsonData({ value, onChange }: { value: Value; onChange: (value: Value) => void }) {
  const [text, setText] = useState(() => JSON.stringify(value.data, null, 2));
  const [error, setError] = useState<string>();
  function edit(next: string) {
    setText(next);
    try {
      onChange({ ...value, data: JSON.parse(next) as never });
      setError(undefined);
    } catch (failure) {
      setError(String(failure));
    }
  }
  return (
    <label className="flex flex-col gap-1">
      <span className="caps-label">Data (JSON)</span>
      <textarea
        className="textarea h-40 w-full font-mono text-label"
        value={text}
        onChange={(event) => edit(event.target.value)}
      />
      {error && <span className="text-label text-error">{error}</span>}
    </label>
  );
}

function emptyValue(format: FormatId, list: boolean): Value {
  if (list) return { format, list, data: [] };
  return { format, list, data: format === 'url' ? 'https://example.com/' : {} } as Value;
}
