import type { Counter, Histogram, Span } from '@opentelemetry/api';
import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Run, RunCause } from '../core/run.ts';
import type { PipeId } from '../core/pipe.ts';

/**
 * Traces and counts pipe runs. Each run gets a span, so the fetches it makes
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
        this.#record(span, run);
        this.#duration.record((performance.now() - started) / 1000, {
          cause,
          status: run.status,
        });
        return run;
      } catch (error) {
        span.recordException(error as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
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
