import { useCallback, useEffect, useRef, useState } from 'react';
import type { Run, RunProgress } from '../core/run.ts';
import { api } from './api.ts';
import type { RunOptions } from './api.ts';

const FIRST_POLL_MS = 300;
const POLL_MS = 1000;
/** A busy server can miss a poll. Give up only after this many misses in a row. */
const MAX_MISSES = 5;

export interface RunWatch {
  /** Set while the pipe runs, whoever started the run. */
  progress: RunProgress | undefined;
  /** Starts a run, or joins the one under way. */
  start: (options?: RunOptions) => Promise<void>;
}

/**
 * Runs a pipe and follows how far it has got. Also picks up a run that was
 * already under way when the page opened. `onEnd` gets the finished run, or the
 * error when the run could not be started or followed.
 */
export function useRun(pipeId: string, onEnd: (end: Run | Error) => void): RunWatch {
  const [progress, setProgress] = useState<RunProgress>();
  const latestOnEnd = useRef(onEnd);
  useEffect(() => {
    latestOnEnd.current = onEnd;
  });
  const following = useRef<AbortController>(undefined);

  /** Stops following any earlier run. The signal aborts when this one is replaced in turn. */
  const takeOver = useCallback((): AbortSignal => {
    following.current?.abort();
    following.current = new AbortController();
    return following.current.signal;
  }, []);

  const follow = useCallback(
    async (first: RunProgress, signal: AbortSignal) => {
      if (signal.aborted) return;
      setProgress(first);
      const end = await watch(pipeId, signal, setProgress).catch(toError);
      if (signal.aborted) return;
      setProgress(undefined);
      if (end !== undefined) latestOnEnd.current(end);
    },
    [pipeId],
  );

  useEffect(() => {
    const signal = takeOver();
    api.runProgress(pipeId).then(
      (first) => (first === null ? undefined : follow(first, signal)),
      () => undefined, // The page works without it, and Run reports its own errors.
    );
    return () => following.current?.abort();
  }, [follow, pipeId, takeOver]);

  const start = useCallback(
    async (options: RunOptions = {}) => {
      const signal = takeOver();
      try {
        const first = await api.startRun(pipeId, options);
        if (first === null) throw new Error('the run ended before it began');
        await follow(first, signal);
      } catch (error) {
        if (!signal.aborted) latestOnEnd.current(toError(error));
      }
    },
    [follow, pipeId, takeOver],
  );
  return { progress, start };
}

/** Polls until the run ends. Undefined when `signal` aborts first. */
async function watch(
  pipeId: string,
  signal: AbortSignal,
  onProgress: (progress: RunProgress) => void,
): Promise<Run | undefined> {
  let misses = 0;
  for (let wait = FIRST_POLL_MS; ; wait = POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (signal.aborted) return undefined;
    try {
      const progress = await api.runProgress(pipeId);
      const ended = progress === null ? (await api.listRuns(pipeId, 1))[0] : undefined;
      if (signal.aborted) return undefined;
      if (ended !== undefined) return ended;
      if (progress !== null) onProgress(progress);
      misses = 0;
    } catch (error) {
      misses += 1;
      if (misses >= MAX_MISSES) throw error;
    }
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
