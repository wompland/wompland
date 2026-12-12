import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';

/**
 * Traces outgoing fetches. Spans keep the URL without its query string, which
 * can carry keys. The instrumentation itself takes out only a few known ones.
 */
export function fetchSpans(): UndiciInstrumentation {
  return new UndiciInstrumentation({
    startSpanHook: ({ origin, path }) => {
      const url = new URL(path, origin);
      return { 'url.full': url.origin + url.pathname, 'url.query': undefined };
    },
  });
}
