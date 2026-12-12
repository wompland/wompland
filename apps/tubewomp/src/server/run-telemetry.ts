import type { Counter, Histogram, Span } from '@opentelemetry/api';
import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import { log } from '@wompland/telemetry';
import type { Run, RunCause } from '../core/run.ts';
import type { PipeId } from '../core/pipe.ts';

/**
 * Traces, counts and logs pipe runs. Each run gets a span, so the fetches it makes
 * nest under it even when no request started it, such as a scheduled run.
 * Create it after the OpenTelemetry SDK starts: a meter taken before then
 * never records.
 */
export class RunTelemetry {
  readonly #tracer = trace.getTracer('tubewomp');
  readonly #runs: Counter;
  readonly #duration: Histogram;

  constructor() {
    const meter = metrics.getMeter('tubewomp');
    this.#runs = meter.createCounter('tubewomp.runs', {
      description: 'Pipe runs, by cause and status',
    });
    this.#duration = meter.createHistogram('tubewomp.run.duration', {
      description: 'How long pipe runs take, by cause and status',
      unit: 's',
    });
  }

  /** Runs `execute` inside a span for the run, and records how it ended. */
  trace(pipeId: PipeId, cause: RunCause, execute: () => Promise<Run>): Promise<Run> {
    const attributes = { 'tubewomp.pipe.id': pipeId, 'tubewomp.run.cause': cause };
    return this.#tracer.startActiveSpan('run pipe', { attributes }, async (span) => {
      const started = performance.now();
      try {
        const run = await execute();
        const seconds = (performance.now() - started) / 1000;
        this.#record(span, run);
        this.#duration.record(seconds, { cause, status: run.status });
        logRun(run, seconds);
        return run;
      } catch (error) {
        span.recordException(error as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
        log.error(`Run of pipe ${pipeId} crashed`, error, attributes);
        throw error;
      } finally {
        span.end();
      }
    });
  }

  #record(span: Span, run: Run): void {
    span.setAttribute('tubewomp.run.status', run.status);
    if (run.status === 'failed') {
      span.setStatus({ code: SpanStatusCode.ERROR, message: run.error ?? 'A block failed' });
    }
    this.#runs.add(1, { cause: run.cause, status: run.status });
  }
}

/** A failed run is logged as an error, and one that dropped items as a warning. */
function logRun(run: Run, seconds: number): void {
  const errors = runErrors(run);
  const dropped = droppedItems(run);
  const attributes = {
    'tubewomp.pipe.id': run.pipeId,
    'tubewomp.run.id': run.id,
    'tubewomp.run.cause': run.cause,
    'tubewomp.run.status': run.status,
    'tubewomp.run.duration': seconds,
    'tubewomp.run.dropped_items': dropped,
  };
  const items = `${dropped} ${dropped === 1 ? 'item' : 'items'} dropped`;
  const summary = [
    `Run of pipe ${run.pipeId} (${run.cause}) ${run.status} in ${seconds.toFixed(1)} s`,
    ...(dropped > 0 ? [items] : []),
    ...errors,
  ].join('; ');
  if (run.status === 'failed') log.error(summary, undefined, attributes);
  else if (dropped > 0) log.warn(summary, attributes);
  else log.info(summary, attributes);
}

function runErrors(run: Run): string[] {
  const blocks = Object.entries(run.blocks).flatMap(([id, result]) =>
    result.status === 'failed' ? [`block ${id}: ${result.error}`] : [],
  );
  return run.error === undefined ? blocks : [run.error, ...blocks];
}

function droppedItems(run: Run): number {
  return Object.values(run.blocks).reduce(
    (total, result) => total + ('warnings' in result ? (result.warnings?.length ?? 0) : 0),
    0,
  );
}
