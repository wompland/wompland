import { useState } from 'react';
import { api } from '../api.ts';
import { PageState } from '../components/PageState.tsx';
import { href, navigate } from '../router.ts';
import { useLoad } from '../useLoad.ts';

export function DeletePipePage({ pipeId }: { pipeId: string }) {
  const pipe = useLoad(() => api.getPipe(pipeId), pipeId);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();

  async function deletePipe() {
    setDeleting(true);
    try {
      await api.deletePipe(pipeId);
      navigate({ page: 'pipes' });
    } catch (failure) {
      setError(`Could not delete: ${failure instanceof Error ? failure.message : String(failure)}`);
      setDeleting(false);
    }
  }

  return (
    <section className="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">
      <PageState load={pipe}>
        {({ name }) => (
          <>
            <h1 className="mb-4 text-h2 font-bold tracking-tight md:text-h1">Delete {name}?</h1>
            <p className="mb-6">
              This also deletes its runs, and everything it publishes goes offline. You cannot undo
              this.
            </p>
            {error && (
              <p className="mb-4 text-error" role="alert">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-error"
                disabled={deleting}
                onClick={() => void deletePipe()}
              >
                Delete pipe
              </button>
              <a className="btn btn-ghost" href={href({ page: 'pipes' })}>
                Cancel
              </a>
            </div>
          </>
        )}
      </PageState>
    </section>
  );
}
