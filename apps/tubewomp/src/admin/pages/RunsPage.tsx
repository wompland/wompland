import { useState } from 'react';
import { api } from '../api.ts';
import type { Run } from '../../core/run.ts';
import { PageState } from '../components/PageState.tsx';
import { duration, formatTime, StatusBadge } from '../components/RunStatus.tsx';
import { href } from '../router.ts';
import { useLoad } from '../useLoad.ts';

export function RunsPage({ pipeId }: { pipeId: string }) {
  const page = useLoad(
    async () => ({ pipe: await api.getPipe(pipeId), runs: await api.listRuns(pipeId) }),
    pipeId,
  );
  const [running, setRunning] = useState(false);

  async function runNow() {
    setRunning(true);
    await api.runPipe(pipeId).finally(() => setRunning(false));
    page.reload();
  }

  return (
    <section className="mx-auto w-full max-w-5xl p-6">
      <PageState load={page}>
        {({ pipe, runs }) => (
          <>
            <div className="mb-6 flex items-center justify-between">
              <h1 className="text-h1 font-bold tracking-tight">Runs of {pipe.name}</h1>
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
                  disabled={running}
                  onClick={() => void runNow()}
                >
                  {running ? 'Running…' : 'Run now'}
                </button>
              </div>
            </div>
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
    <table className="table border-2 border-base-content">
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
          <tr key={run.id} className="align-top">
            <td className="text-small">{formatTime(run.startedAt)}</td>
            <td className="text-small">{run.cause}</td>
            <td>
              <StatusBadge status={run.status} />
            </td>
            <td className="whitespace-nowrap text-small">
              {duration(run.startedAt, run.finishedAt)}
            </td>
            <td className="text-small">
              {run.error && <p className="text-error">{run.error}</p>}
              <ul>
                {Object.entries(run.blocks).map(([blockId, result]) => (
                  <li key={blockId} className="flex items-center gap-2">
                    <code className="font-mono">{blockId}</code>{' '}
                    <StatusBadge status={result.status} />
                    {result.status === 'failed' && (
                      <span className="text-error">{result.error}</span>
                    )}
                    {result.status === 'succeeded' && result.warnings && (
                      <span className="text-warning">{result.warnings.length} items dropped</span>
                    )}
                  </li>
                ))}
              </ul>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
