import assert from 'node:assert/strict';
import { before, beforeEach, describe, it } from 'node:test';
import { trace } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { Hono } from 'hono';
import { requestSpans } from './request-spans.ts';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });

before(() => {
  trace.setGlobalTracerProvider(provider);
});

beforeEach(() => exporter.reset());

function testApp(): Hono {
  const app = new Hono();
  app.use(requestSpans());
  app.use('/items/*', async (_c, next) => next());
  app.get('/items/:id', (c) => c.text(c.req.param('id')));
  app.use('*', (c) => Promise.resolve(c.text('fallback', 404)));
  return app;
}

async function finishedSpans() {
  await provider.forceFlush();
  return exporter.getFinishedSpans();
}

describe('requestSpans', () => {
  it('names each span after the route handler that answered, not a middleware', async () => {
    await testApp().request('/items/42');
    const [span] = await finishedSpans();
    assert.equal(span?.name, 'GET /items/:id');
    assert.equal(span.attributes['http.route'], '/items/:id');
  });

  it('names requests that no route handler answered after the catch-all', async () => {
    await testApp().request('/nothing-here');
    const [span] = await finishedSpans();
    assert.equal(span?.name, 'GET /*');
    assert.equal(span.attributes['http.response.status_code'], 404);
  });

  it('keeps the query string out of the span', async () => {
    await testApp().request('/items/42?token=secret');
    const [span] = await finishedSpans();
    assert.equal(span?.attributes['url.full'], 'http://localhost/items/42');
  });
});
