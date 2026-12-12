import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it } from 'node:test';
import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import { DataPointType, MeterProvider, MetricReader } from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { blogrollPipe, chain, publish, source, transform } from '../core/pipe-fixtures.ts';
import type { PipeDraft } from '../core/pipe.ts';
import { fixture, stubContext } from '../core/testing.ts';
import { Runner } from './runner.ts';
import { LOCAL_OWNER, Store } from './store.ts';

class TestMetricReader extends MetricReader {
  protected onForceFlush(): Promise<void> {
    return Promise.resolve();
  }

  protected onShutdown(): Promise<void> {
    return Promise.resolve();
  }
}

const exporter = new InMemorySpanExporter();
const tracerProvider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});
const reader = new TestMetricReader();

const pages = {
  'https://blogroll.example/': fixture('blogroll.html'),
  'https://alice.example/': fixture('site-rss.html'),
  'https://bob.example/blog/': fixture('site-atom.html'),
};

let store: Store;
let runner: Runner;

before(() => {
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
});

beforeEach(() => {
  exporter.reset();
  store = new Store(':memory:');
  runner = new Runner({ store, fetch: stubContext(pages).fetch });
});

afterEach(() => store.close());

async function runSpans() {
  await tracerProvider.forceFlush();
  return exporter.getFinishedSpans().filter((span) => span.name === 'run pipe');
}

async function runsCounted(attributes: Record<string, string>): Promise<number> {
  const { resourceMetrics } = await reader.collect();
  const wanted = JSON.stringify(Object.entries(attributes).sort());
  for (const metric of resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics)) {
    if (metric.descriptor.name !== 'tubewomp.runs' || metric.dataPointType !== DataPointType.SUM) {
      continue;
    }
    const point = metric.dataPoints.find(
      ({ attributes: actual }) => JSON.stringify(Object.entries(actual).sort()) === wanted,
    );
    if (point !== undefined) return point.value;
  }
  return 0;
}

describe('run telemetry', () => {
  it('traces a run with its pipe, cause and status', async () => {
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    await runner.request(pipe.id, 'schedule');
    const [span] = await runSpans();
    assert.deepEqual(span?.attributes, {
      'tubewomp.pipe.id': pipe.id,
      'tubewomp.run.cause': 'schedule',
      'tubewomp.run.status': 'succeeded',
    });
  });

  it('marks the span of a failed run as an error', async () => {
    const pipe = store.createPipe(
      LOCAL_OWNER,
      chain(source('s', 'https://a.example/'), transform('l', 'links'), publish('p', 'x')),
    );
    await runner.request(pipe.id, 'manual');
    const [span] = await runSpans();
    assert.equal(span?.status.code, SpanStatusCode.ERROR);
    assert.match(span.status.message ?? '', /Cannot connect url to html/);
  });

  it('counts runs by cause and status', async () => {
    const before = await runsCounted({ cause: 'manual', status: 'succeeded' });
    const pipe = store.createPipe(LOCAL_OWNER, blogrollPipe());
    await runner.request(pipe.id, 'manual');
    assert.equal(await runsCounted({ cause: 'manual', status: 'succeeded' }), before + 1);
  });

  it('logs each run: a warning when it dropped items, an error when it failed', async (test) => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) {
      test.mock.method(console, level, (line: string) => lines.push(`${level}: ${line}`));
    }
    const run = async (draft: PipeDraft, served: Record<string, string>) => {
      const pipe = store.createPipe(LOCAL_OWNER, draft);
      await new Runner({ store, fetch: stubContext(served).fetch }).request(pipe.id, 'manual');
    };
    const plain = chain(source('src', 'https://blogroll.example/'), transform('fetch', 'fetch'));
    await run(plain, pages);
    await run(blogrollPipe(), pages); // one of its sites is not in pages
    await run(plain, {});
    assert.equal(lines.length, 3);
    assert.match(lines[0] ?? '', /^info: Run of pipe \S+ \(manual\) succeeded in [\d.]+ s$/);
    assert.match(lines[1] ?? '', /^warn: .* succeeded in [\d.]+ s; 1 item dropped$/);
    assert.match(lines[2] ?? '', /^error: .* failed in [\d.]+ s; block fetch: .*returned 404/);
  });
});
