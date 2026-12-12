import assert from 'node:assert/strict';
import { before, beforeEach, describe, it } from 'node:test';
import { trace } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import type { TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders } from './testing.ts';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
let t: TestApp;

before(() => {
  trace.setGlobalTracerProvider(provider);
});

async function finishedSpans() {
  await provider.forceFlush();
  return exporter.getFinishedSpans();
}

beforeEach(async () => {
  exporter.reset();
  // With the static files, as in production, so their catch-all route is matched too.
  t = await createTestApp({ mailer: new FakeMailer(), assetsDir: 'src/public' });
});

describe('request spans', () => {
  it('are named after the route', async () => {
    await t.app.request('/login/email/verify?token=secret-token');
    const [span] = await finishedSpans();
    assert.equal(span?.name, 'GET /login/email/verify');
    assert.equal(span.attributes['http.route'], '/login/email/verify');
  });

  it('name the route that answered when a later one also matches', async () => {
    await t.app.request('/login/email', {
      method: 'POST',
      headers: formHeaders(),
      body: new URLSearchParams({ email: 'ada@example.com' }),
    });
    const [span] = await finishedSpans();
    assert.equal(span?.name, 'POST /login/email');
  });

  it('name static files and missing pages after the catch-all route', async () => {
    await t.app.request('/favicon.svg');
    await t.app.request('/no-such-page');
    const spans = await finishedSpans();
    assert.deepEqual(
      spans.map((span) => [span.name, span.attributes['http.response.status_code']]),
      [
        ['GET /*', 200],
        ['GET /*', 404],
      ],
    );
  });

  it('leave out the query string, which carries tokens and codes', async () => {
    await t.app.request('/login/email/verify?token=secret-token');
    await t.app.request('/authorize?client_id=c&code_challenge=secret-challenge');
    const urls = (await finishedSpans()).map((span) => span.attributes['url.full']);
    assert.deepEqual(urls, ['http://localhost/login/email/verify', 'http://localhost/authorize']);
  });
});
