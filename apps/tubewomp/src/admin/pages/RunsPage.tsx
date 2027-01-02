import { useState } from 'react';
import { api } from '../api.ts';
import type { Run } from '../../core/run.ts';
import { PageState } from '../components/PageState.tsx';
import {
  duration,
  formatTime,
  RunProgressText,
  StatusBadge,
  StopButton,
} from '../components/RunStatus.tsx';
import { href } from '../router.ts';
import { useLoad } from '../useLoad.ts';
import { useRun } from '../useRun.ts';

export function RunsPage({ pipeId }: { pipeId: string }) {
  const page = useLoad(
    async () => ({ pipe: await api.getPipe(pipeId), runs: await api.listRuns(pipeId) }),
    pipeId,
  );
  const [error, setError] = useState<string>();
  const { progress, start } = useRun(pipeId, (end) => {
    setError(end instanceof Error ? `Could not run: ${end.message}` : undefined);
    page.reload();
  });

  return (
    <section className="mx-auto w-full max-w-3xl p-4 md:p-6">
      <PageState load={page}>
        {({ pipe, runs }) => (
          <>
            <a className="link text-small" href={href({ page: 'pipes' })}>
              Pipes
            </a>
            <div className="mt-2 mb-6 flex flex-wrap items-center justify-between gap-4">
              <h1 className="text-h2 font-bold tracking-tight wrap-anywhere md:text-h1">
                Runs of {pipe.name}
              </h1>
              <div className="flex gap-2">
                <a
                  className="btn btn-outline border-base-content"
                  href={href({ page: 'editor', pipeId })}
                >
                  Edit pipe
                </a>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={progress !== undefined}
                  onClick={() => void start()}
                >
                  {progress ? 'Running…' : 'Run now'}
                </button>
              </div>
            </div>
            {error && <p className="mb-4 text-error">{error}</p>}
            {progress && (
              <div className="mb-4 flex items-center gap-3">
                <StopButton pipeId={pipeId} />
                <RunProgressText progress={progress} />
              </div>
            )}
            {runs.length === 0 ? (
              <p className="text-[var(--muted)]">This pipe has not run yet.</p>
            ) : (
              <RunTable runs={runs} />
            )}
          </>
        )}
      </PageState>
    </section>
  );
}

function RunTable({ runs }: { runs: Run[] }) {
  return (
    <table className="table stacked-on-phone border-2 border-base-content [&_td]:align-top">
      <thead>
        <tr className="caps-label">
          <th>Started</th>
          <th>Cause</th>
          <th>Status</th>
          <th>Took</th>
          <th>Blocks</th>
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => (
          <tr key={run.id}>
            <td className="text-small" data-label="Started">
              {formatTime(run.startedAt)}
            </td>
            <td className="text-small" data-label="Cause">
              {run.cause}
            </td>
            <td data-label="Status">
              <StatusBadge status={run.status} />
            </td>
            <td className="whitespace-nowrap text-small" data-label="Took">
              {duration(run.startedAt, run.finishedAt)}
            </td>
            <td className="text-small" data-label="Blocks">
              {run.error && <p className="mb-2 text-error wrap-anywhere">{run.error}</p>}
              <BlockResults blocks={run.blocks} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Each block's name and status in two columns, with what went wrong on a line of its own. */
function BlockResults({ blocks }: { blocks: Run['blocks'] }) {
  return (
    <ul className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
      {Object.entries(blocks).map(([blockId, result]) => (
        <li key={blockId} className="col-span-full grid grid-cols-subgrid items-start">
          <code className="font-mono wrap-anywhere">{blockId}</code>
          <span>
            <StatusBadge status={result.status} />
          </span>
          {result.status === 'failed' && (
            <p className="col-span-full text-error wrap-anywhere">{result.error}</p>
          )}
          {'warnings' in result && result.warnings && (
            <p className="col-span-full text-warning">{result.warnings.length} items dropped</p>
          )}
        </li>
      ))}
    </ul>
  );
}
