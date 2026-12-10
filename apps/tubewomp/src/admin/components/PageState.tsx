import type { ReactNode } from 'react';
import type { Load } from '../useLoad.ts';

/** Renders `children` with the data once it loads, and the loading or error state until then. */
export function PageState<T>({
  load,
  children,
}: {
  load: Load<T>;
  children: (data: T) => ReactNode;
}) {
  if (load.state === 'loading') return <p className="p-6 text-[var(--muted)]">Loading…</p>;
  if (load.state === 'failed')
    return <p className="p-6 text-error">Could not load: {load.error}</p>;
  return <>{children(load.data)}</>;
}
