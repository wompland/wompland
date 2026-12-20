import { useMemo, useState } from 'react';
import type { Pipe } from '../../core/pipe.ts';
import type { Run } from '../../core/run.ts';
import type { RunOptions, TransformerInfo } from '../api.ts';
import { useRun } from '../useRun.ts';
import { BlockPanel } from './BlockPanel.tsx';
import { Canvas, useFitAfterRender } from './Canvas.tsx';
import { EditorContext } from './EditorContext.ts';
import type { EditorState } from './EditorContext.ts';
import { EditorToolbar } from './EditorToolbar.tsx';
import type { Message } from './EditorToolbar.tsx';
import { PipeSidebar } from './PipeSidebar.tsx';
import { RunLogPanel } from './RunLogPanel.tsx';
import { runSummary } from './run-summary.ts';
import { useAnalysis } from './useAnalysis.ts';
import { useDraft } from './useDraft.ts';
import { useSave } from './useSave.ts';
import { useStarts } from './useStarts.ts';

interface EditorProps {
  pipe: Pipe;
  lastRun: Run | undefined;
  transformers: TransformerInfo[];
}

export function Editor({ pipe: loaded, lastRun: initialRun, transformers }: EditorProps) {
  const pipe = useDraft(loaded);
  const saveState = useSave(loaded.id, pipe.draft);
  const analysis = useAnalysis(pipe.draft);
  const fitAfterRender = useFitAfterRender();
  const [lastRun, setLastRun] = useState(initialRun);
  const [logOpen, setLogOpen] = useState(false);
  const [message, setMessage] = useState<Message>();
  const { progress, start } = useRun(loaded.id, (end) => {
    if (end instanceof Error) {
      setMessage({ text: `Could not run: ${end.message}`, error: true });
      return;
    }
    setLastRun(end);
    setMessage({ text: runSummary(end), error: end.status !== 'succeeded' });
  });
  const starts = useStarts(loaded.id, pipe.draft, lastRun);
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
  const selected = pipe.nodes.find((node) => node.selected);

  function save(): Promise<void> {
    return saveState.save().then(() => setMessage({ text: 'Saved.', error: false }));
  }

  function showSaveError(error: unknown) {
    setMessage({ text: `Could not save: ${String(error)}`, error: true });
  }

  async function saveAndRun(options?: RunOptions) {
    if (saveState.dirty) await save();
    setMessage(undefined);
    setLogOpen(true);
    await start(options);
  }

  function run(options?: RunOptions) {
    void saveAndRun(options).catch(showSaveError);
  }

  function tidy() {
    pipe.tidy();
    fitAfterRender();
  }

  return (
    <EditorContext.Provider value={editorState}>
      <EditorToolbar
        pipeId={loaded.id}
        pipe={pipe}
        saveState={saveState}
        progress={progress}
        message={message}
        logOpen={logOpen}
        onSave={() => void save().catch(showSaveError)}
        onRun={run}
        onTidy={tidy}
        onToggleLog={() => setLogOpen(!logOpen)}
      />
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <PipeSidebar
          transformers={transformers}
          triggers={pipe.triggers}
          issues={analysis.issues}
          onAdd={pipe.addBlock}
          onTriggersChange={pipe.setTriggers}
        />
        <div className="h-[50dvh] lg:h-auto lg:min-h-[600px] lg:flex-1" data-testid="canvas">
          <Canvas pipe={pipe} analysis={analysis} />
        </div>
        {selected && (
          <aside className="border-t-2 border-base-content p-4 lg:w-96 lg:overflow-y-auto lg:border-t-0 lg:border-l-2">
            <BlockPanel
              key={selected.id}
              block={selected.data.block}
              result={lastRun?.blocks[selected.id]}
              onChange={(block) => pipe.changeBlock(selected.id, block)}
              onDelete={() => pipe.deleteBlock(selected.id)}
              canRunFromHere={starts.has(selected.id)}
              busy={saveState.saving || progress !== undefined}
              onRunFromHere={() => run({ from: selected.id })}
            />
          </aside>
        )}
      </div>
      {logOpen && <RunLogPanel pipeId={loaded.id} running={progress !== undefined} />}
    </EditorContext.Provider>
  );
}
