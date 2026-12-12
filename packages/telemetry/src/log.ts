import { inspect } from 'node:util';
import type { Attributes } from '@opentelemetry/api';
import { logs, SeverityNumber } from '@opentelemetry/api';
import { redact } from './redact.ts';

type Level = 'info' | 'warn' | 'error';

const SEVERITIES: Record<Level, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/**
 * Logs to the console and, once `startTelemetry` has run, to OpenTelemetry. A
 * line logged while a request or another span is active links to its trace.
 * Messages and errors are redacted (see `redact`); attributes are sent as they
 * are, so keep personal data out of them.
 */
export const log = {
  info(message: string, attributes?: Attributes): void {
    write('info', message, attributes);
  },
  warn(message: string, attributes?: Attributes): void {
    write('warn', message, attributes);
  },
  /** `error` is what was thrown, if anything was. Its causes are logged too. */
  error(message: string, error?: unknown, attributes?: Attributes): void {
    write('error', message, { ...attributes, ...exceptionAttributes(error) });
  },
};

function write(level: Level, message: string, attributes: Attributes = {}): void {
  const body = redact(message);
  const stack = attributes['exception.stacktrace'];
  console[level](typeof stack === 'string' ? `${body}\n${stack}` : body);
  logs.getLogger('@wompland/telemetry').emit({
    severityNumber: SEVERITIES[level],
    severityText: level.toUpperCase(),
    body,
    attributes,
  });
}

function exceptionAttributes(error: unknown): Attributes {
  if (error === undefined) return {};
  if (!(error instanceof Error)) return { 'exception.message': redact(textOf(error)) };
  return {
    'exception.type': error.constructor.name,
    'exception.message': redact(error.message),
    'exception.stacktrace': redact(stackWithCauses(error)),
  };
}

function stackWithCauses(error: Error): string {
  const seen = new Set<unknown>();
  const stacks: string[] = [];
  for (let cause: unknown = error; cause !== undefined && !seen.has(cause);) {
    seen.add(cause);
    stacks.push(textOf(cause));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return stacks.join('\nCaused by: ');
}

function textOf(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.stack ?? thrown.message;
  return typeof thrown === 'string' ? thrown : inspect(thrown);
}
