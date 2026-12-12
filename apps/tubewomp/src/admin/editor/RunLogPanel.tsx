import type { LogStore, SocklogControls, SocklogViewer } from '@andrewshell/socklog';
import '@andrewshell/socklog';
import type { DetailedHTMLProps, HTMLAttributes } from 'react';
import { useEffect, useRef } from 'react';
import type { RunLogLine } from '../../server/run-log.ts';
import { api } from '../api.ts';

const POLL_MS = 1000;

type ElementProps<E> = DetailedHTMLProps<HTMLAttributes<E>, E>;

declare module 'react' {
  // Augmenting React's JSX types is how it learns of custom elements.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'socklog-viewer': ElementProps<SocklogViewer>;
      'socklog-controls': ElementProps<SocklogControls>;
    }
  }
}

interface RunLogPanelProps {
  pipeId: string;
  running: boolean;
}

/**
 * What the pipe's newest run did, newest line first. socklog draws it. Its own
 * WebSocket client is not used, because that stamps each line with the time it
 * arrived, which is wrong for the lines from before the panel opened.
 */
export function RunLogPanel({ pipeId, running }: RunLogPanelProps) {
  const viewer = useRef<SocklogViewer>(null);
  const controls = useRef<SocklogControls>(null);
  const seen = useRef(0);

  useEffect(() => {
    const store = viewer.current?.getStore() ?? null;
    if (controls.current !== null) controls.current.store = store;
    seen.current = 0;
  }, [pipeId]);

  // Runs once more when the run ends, which fetches its last lines.
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const store = viewer.current?.getStore();
      // A paused store throws lines away, so leave them on the server until it resumes.
      if (store && !store.paused) {
        const lines = await api.runLog(pipeId, seen.current).catch(() => []);
        if (!current) return;
        seen.current = lines.at(-1)?.seq ?? seen.current;
        addLines(store, lines);
      }
      if (running || store?.paused) timer = setTimeout(() => void poll(), POLL_MS);
    }
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [pipeId, running]);

  return (
    <section
      aria-label="Run log"
      className="run-log sticky bottom-0 z-10 flex h-72 max-h-[40dvh] flex-col border-t-2 border-base-content bg-base-100"
    >
      <socklog-controls ref={controls} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <socklog-viewer ref={viewer} />
      </div>
    </section>
  );
}

function addLines(store: LogStore, lines: RunLogLine[]): void {
  for (const { seq, at, text } of lines) {
    store.add({ id: String(seq), timestamp: new Date(at), data: text, raw: text });
  }
}
