import type { RunProgress } from '../../core/run.ts';
import type { RunOptions } from '../api.ts';
import { RunProgressText, StopButton } from '../components/RunStatus.tsx';
import { href } from '../router.ts';
import type { DraftState } from './useDraft.ts';
import type { SaveState } from './useSave.ts';

/** What the last save or run came to. */
export interface Message {
  text: string;
  error: boolean;
}

interface EditorToolbarProps {
  pipeId: string;
  pipe: DraftState;
  saveState: SaveState;
  progress: RunProgress | undefined;
  message: Message | undefined;
  logOpen: boolean;
  onSave: () => void;
  onRun: (options?: RunOptions) => void;
  onTidy: () => void;
  onToggleLog: () => void;
}

export function EditorToolbar({
  pipeId,
  pipe,
  saveState,
  progress,
  message,
  logOpen,
  onSave,
  onRun,
  onTidy,
  onToggleLog,
}: EditorToolbarProps) {
  const busy = saveState.saving || progress !== undefined;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b-2 border-base-content px-4 py-2">
      <input
        aria-label="Pipe name"
        className="input input-sm w-full font-semibold md:w-72"
        value={pipe.name}
        onChange={(event) => pipe.setName(event.target.value)}
      />
      <button
        type="button"
        className="btn btn-sm btn-outline border-base-content"
        disabled={!saveState.dirty || busy}
        onClick={() => onSave()}
      >
        {saveLabel(saveState)}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        disabled={busy}
        onClick={() => onRun()}
      >
        {progress ? 'Running…' : 'Run'}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline border-base-content"
        title="Run every block, even after a block set to stop when unchanged, and look up every feed again"
        disabled={busy}
        onClick={() => onRun({ all: true })}
      >
        Run all
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline border-base-content"
        disabled={pipe.nodes.length === 0}
        onClick={onTidy}
      >
        Tidy
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline border-base-content"
        aria-expanded={logOpen}
        onClick={() => onToggleLog()}
      >
        {logOpen ? 'Hide log' : 'Show log'}
      </button>
      <a className="link link-primary text-small" href={href({ page: 'runs', pipeId })}>
        Run history
      </a>
      {progress && (
        <>
          <StopButton pipeId={pipeId} />
          <RunProgressText progress={progress} />
        </>
      )}
      {message && !progress && (
        <span className={`text-small ${message.error ? 'text-error' : 'text-success'}`}>
          {message.text}
        </span>
      )}
    </div>
  );
}

function saveLabel({ saving, dirty }: SaveState): string {
  if (saving) return 'Saving…';
  return dirty ? 'Save' : 'Saved';
}
