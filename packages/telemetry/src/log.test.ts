import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { logs, SeverityNumber } from '@opentelemetry/api';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { log } from './log.ts';
import { redact } from './redact.ts';

const exporter = new InMemoryLogRecordExporter();
const printed: string[] = [];

before(() => {
  logs.setGlobalLoggerProvider(
    new LoggerProvider({ processors: [new SimpleLogRecordProcessor({ exporter })] }),
  );
  for (const level of ['info', 'warn', 'error'] as const) {
    mock.method(console, level, (line: string) => printed.push(line));
  }
});

beforeEach(() => {
  exporter.reset();
  printed.length = 0;
});

after(() => {
  mock.restoreAll();
  logs.disable();
});

describe('log', () => {
  it('prints a line and sends it with its level and attributes', () => {
    log.warn('Two items dropped', { dropped: 2 });
    const [record] = exporter.getFinishedLogRecords();
    assert.deepEqual(printed, ['Two items dropped']);
    assert.equal(record?.body, 'Two items dropped');
    assert.equal(record.severityNumber, SeverityNumber.WARN);
    assert.equal(record.severityText, 'WARN');
    assert.equal(record.attributes.dropped, 2);
  });

  it('records an error with the causes behind it', () => {
    const cause = new Error('connect ECONNREFUSED');
    log.error('Could not fetch', new TypeError('fetch failed', { cause }));
    const [record] = exporter.getFinishedLogRecords();
    assert.equal(record?.attributes['exception.type'], 'TypeError');
    assert.equal(record.attributes['exception.message'], 'fetch failed');
    const stack = String(record.attributes['exception.stacktrace']);
    assert.match(stack, /TypeError: fetch failed[^]*Caused by: Error: connect ECONNREFUSED/);
    assert.equal(printed[0], `Could not fetch\n${stack}`);
  });

  it('survives an error that is its own cause, and a thrown string', () => {
    const error = new Error('loop');
    error.cause = error;
    log.error('Failed', error);
    log.error('Failed', 'just text');
    assert.equal(exporter.getFinishedLogRecords()[1]?.attributes['exception.message'], 'just text');
  });

  it('redacts messages and errors, in the console as well', () => {
    const error = new Error('550 <ada@example.com> rejected', {
      cause: new Error('GET https://a.example/feed?key=secret failed'),
    });
    log.error('Mail to ada@example.com not sent', error);
    const sent = JSON.stringify(
      exporter.getFinishedLogRecords().map((r) => [r.body, r.attributes]),
    );
    for (const text of [sent, ...printed]) {
      assert.doesNotMatch(text, /ada@|secret/);
      assert.match(text, /a\.example\/feed/);
    }
  });
});

describe('redact', () => {
  it('keeps URLs without their query, fragment and credentials', () => {
    assert.equal(redact('GET https://a.example/x?k=1 failed'), 'GET https://a.example/x?… failed');
    assert.equal(redact('https://me:pw@a.example/#t=1'), 'https://a.example/');
    assert.equal(redact('(http://localhost:8787/a)'), '(http://localhost:8787/a)');
    assert.equal(redact('https://a.example/ada@b.example'), 'https://a.example/<email>');
  });

  it('leaves package paths in stack traces alone', () => {
    const line = 'at run (file:///repo/node_modules/.pnpm/@hono+node-server@2.0.1/index.mjs:3:1)';
    assert.equal(redact(line), line);
  });
});
