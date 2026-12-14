import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import type { HistogramMetricData, ViewOptions } from '@opentelemetry/sdk-metrics';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { fetchDurationView } from './fetch-metrics.ts';
import { fetchSpans } from './fetch-spans.ts';

let server: Server;
let port: number;

before(async () => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  server = createServer((_request, response) => response.end());
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
});

after(() => {
  context.disable();
  server.closeAllConnections();
  server.close();
});

/** The duration series left after fetching the same server under two host names. */
async function seriesOfTwoHosts(views: ViewOptions[]) {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const provider = new MeterProvider({
    views,
    readers: [new PeriodicExportingMetricReader({ exporter })],
  });
  const instrumentation = fetchSpans();
  instrumentation.setMeterProvider(provider);
  try {
    await new TracerProvider().getTracer('test').startActiveSpan('request', async () => {
      for (const host of ['127.0.0.1', 'localhost']) {
        await (await fetch(`http://${host}:${port}/`)).text();
      }
    });
    await provider.forceFlush();
    const metrics = exporter.getMetrics().flatMap((m) => m.scopeMetrics.flatMap((s) => s.metrics));
    const duration = metrics.find((m) => m.descriptor.name === 'http.client.request.duration');
    return (duration as HistogramMetricData).dataPoints;
  } finally {
    instrumentation.disable();
    await provider.shutdown();
  }
}

describe('fetchDurationView', () => {
  it('counts every host in one series, so fetching many sites stays cheap', async () => {
    const series = await seriesOfTwoHosts([fetchDurationView]);
    assert.equal(series.length, 1);
    assert.equal(series[0]?.value.count, 2);
  });

  it('keeps the method and the status, and leaves the host to the spans', async () => {
    const [series] = await seriesOfTwoHosts([fetchDurationView]);
    assert.equal(series?.attributes['http.request.method'], 'GET');
    assert.equal(series.attributes['http.response.status_code'], 200);
    assert.equal(series.attributes['server.address'], undefined);
    assert.equal(series.attributes['server.port'], undefined);
  });
});
