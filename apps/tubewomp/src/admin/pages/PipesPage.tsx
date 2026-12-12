import { useState } from 'react';
import { api } from '../api.ts';
import type { PipeWithLastRun } from '../api.ts';
import { PageState } from '../components/PageState.tsx';
import { formatTime, StatusBadge } from '../components/RunStatus.tsx';
import { href, navigate } from '../router.ts';
import { useLoad } from '../useLoad.ts';
import { PublishedLink } from '../PublishedLink.tsx';

export function PipesPage() {
  const pipes = useLoad(api.listPipes, 'pipes');
  const [error, setError] = useState<string>();

  async function createPipe() {
    try {
      const pipe = await api.createPipe({
        name: 'Untitled pipe',
        blocks: [],
        edges: [],
        triggers: [],
      });
      navigate({ page: 'editor', pipeId: pipe.id });
    } catch (failure) {
      setError(String(failure));
    }
  }

  return (
    <section className="mx-auto w-full max-w-5xl p-4 md:p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-h1 font-bold tracking-tight">Pipes</h1>
        <button type="button" className="btn btn-primary" onClick={() => void createPipe()}>
          New pipe
        </button>
      </div>
      {error && <p className="mb-4 text-error">{error}</p>}
      <PageState load={pipes}>
        {(list) =>
          list.length === 0 ? (
            <p className="text-[var(--muted)]">No pipes yet. Make one with New pipe.</p>
          ) : (
            <PipeTable pipes={list} onDelete={pipes.reload} />
          )
        }
      </PageState>
    </section>
  );
}

function PipeTable({ pipes, onDelete }: { pipes: PipeWithLastRun[]; onDelete: () => void }) {
  async function deletePipe(pipe: PipeWithLastRun) {
    if (!window.confirm(`Delete "${pipe.name}" and its runs?`)) return;
    await api.deletePipe(pipe.id);
    onDelete();
  }
  return (
    <table className="table stacked-on-phone border-2 border-base-content">
      <thead>
        <tr className="caps-label">
          <th>Name</th>
          <th>Publishes</th>
          <th>Last run</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {pipes.map((pipe) => (
          <tr key={pipe.id}>
            <td>
              <a
                className="link link-primary font-semibold"
                href={href({ page: 'editor', pipeId: pipe.id })}
              >
                {pipe.name}
              </a>
            </td>
            <td className="text-small" data-label="Publishes">
              {pipe.blocks.flatMap((block) =>
                block.type === 'publish'
                  ? [
                      <PublishedLink
                        key={block.id}
                        className="link link-primary mr-2 font-mono max-lg:break-all"
                        slug={block.slug}
                      />,
                    ]
                  : [],
              )}
            </td>
            <td className="text-small" data-label="Last run">
              {pipe.lastRun ? (
                <span className="flex items-center gap-2">
                  <StatusBadge status={pipe.lastRun.status} /> {formatTime(pipe.lastRun.startedAt)}
                </span>
              ) : (
                <span className="text-[var(--muted)]">never</span>
              )}
            </td>
            <td>
              <div className="flex gap-2 md:justify-end">
                <a
                  className="btn btn-sm btn-outline border-base-content"
                  href={href({ page: 'runs', pipeId: pipe.id })}
                >
                  Runs
                </a>
                <button
                  type="button"
                  className="btn btn-sm btn-outline btn-error"
                  onClick={() => void deletePipe(pipe)}
                >
                  Delete
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
