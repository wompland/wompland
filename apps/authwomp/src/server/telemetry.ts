import { readFileSync } from 'node:fs';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';

/**
 * Starts OpenTelemetry. Traces and metrics go to OTEL_EXPORTER_OTLP_ENDPOINT,
 * configured by the standard OTEL_* variables, such as
 * OTEL_EXPORTER_OTLP_HEADERS for credentials. Outgoing fetches (GitHub,
 * WordPress.com, Brevo) are traced; app.ts traces incoming requests.
 *
 * Call it before createApp: a meter taken before the SDK starts never records.
 * Returns a function that sends what is pending and stops.
 */
export function startTelemetry(): () => Promise<void> {
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({ 'service.name': 'authwomp', 'service.version': version() }),
    instrumentations: [new UndiciInstrumentation()],
    logRecordProcessors: [],
  });
  sdk.start();
  return () => sdk.shutdown();
}

function version(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const value = (manifest as { version?: unknown }).version;
  return typeof value === 'string' ? value : 'unknown';
}
