import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { context } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { fetchSpans, untraced } from './fetch-spans.ts';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
const instrumentation = fetchSpans();
let server: Server;
let origin: string;

before(async () => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  instrumentation.setTracerProvider(provider);
  server = createServer((request, response) => {
    if (request.url?.startsWith('/old')) response.writeHead(302, { location: '/new?key=secret' });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => exporter.reset());

after(() => {
  context.disable();
  instrumentation.disable();
  server.closeAllConnections();
  server.close();
});

const read = async (url: string) => (await fetch(url)).text();

/** The fetch spans left by `work`, run as part of a traced request. */
async function fetchSpansDuring(work: () => Promise<unknown>) {
  await provider.getTracer('test').startActiveSpan('request', async (request) => {
    await work();
    request.end();
  });
  return recordedFetchSpans();
}

async function recordedFetchSpans() {
  await provider.forceFlush();
  return exporter.getFinishedSpans().filter((span) => span.name !== 'request');
}

describe('fetchSpans', () => {
  it('keeps query strings out of the spans of a fetch and the redirects it follows', async () => {
    const spans = await fetchSpansDuring(() => read(`${origin}/old?key=secret`));
    assert.deepEqual(
      spans.map((span) => span.attributes['url.full']),
      [`${origin}/old`, `${origin}/new`],
    );
    assert.doesNotMatch(JSON.stringify(spans.map((span) => span.attributes)), /secret/);
  });

  it('still records where the request went and how it was answered', async () => {
    const [span] = await fetchSpansDuring(() => read(`${origin}/feed`));
    assert.equal(span?.attributes['url.full'], `${origin}/feed`);
    assert.equal(span.attributes['url.path'], '/feed');
    assert.equal(span.attributes['http.response.status_code'], 200);
  });

  it('records nothing for a fetch that no request or job made', async () => {
    await read(`${origin}/feed`);
    assert.deepEqual(await recordedFetchSpans(), []);
  });
});

describe('untraced', () => {
  it('keeps work a request starts out of its trace, later fetches included', async () => {
    const spans = await fetchSpansDuring(() =>
      untraced(async () => {
        await read(`${origin}/list`);
        await read(`${origin}/feed`);
      }),
    );
    assert.deepEqual(spans, []);
  });
});
