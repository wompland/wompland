import { context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';

/**
 * Traces and times the fetches made for a traced request or job, and no
 * others. Spans keep the URL without its query string, which can carry keys.
 * The instrumentation itself takes out only a few known ones.
 */
export function fetchSpans(): UndiciInstrumentation {
  return new UndiciInstrumentation({
    ignoreRequestHook: () => trace.getActiveSpan() === undefined,
    startSpanHook: ({ origin, path }) => {
      const url = new URL(path, origin);
      return { 'url.full': url.origin + url.pathname, 'url.query': undefined };
    },
  });
}

/**
 * Runs work that a request starts but does not wait for, such as checking the
 * feeds of a new list, outside that request's trace. Its fetches go unrecorded.
 */
export function untraced<T>(work: () => T): T {
  return context.with(ROOT_CONTEXT, work);
}
