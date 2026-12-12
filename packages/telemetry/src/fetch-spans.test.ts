import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { fetchSpans } from './fetch-spans.ts';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
const instrumentation = fetchSpans();
let server: Server;
let origin: string;

before(async () => {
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
  instrumentation.disable();
  server.closeAllConnections();
  server.close();
});

async function spansOf(url: string) {
  await (await fetch(url)).text();
  await provider.forceFlush();
  return exporter.getFinishedSpans();
}

describe('fetchSpans', () => {
  it('keeps query strings out of the spans of a fetch and the redirects it follows', async () => {
    const spans = await spansOf(`${origin}/old?key=secret`);
    assert.deepEqual(
      spans.map((span) => span.attributes['url.full']),
      [`${origin}/old`, `${origin}/new`],
    );
    assert.doesNotMatch(JSON.stringify(spans.map((span) => span.attributes)), /secret/);
  });

  it('still records where the request went and how it was answered', async () => {
    const [span] = await spansOf(`${origin}/feed`);
    assert.equal(span?.attributes['url.full'], `${origin}/feed`);
    assert.equal(span.attributes['url.path'], '/feed');
    assert.equal(span.attributes['http.response.status_code'], 200);
  });
});
