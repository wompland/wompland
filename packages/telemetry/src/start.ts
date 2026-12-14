import { readFileSync } from 'node:fs';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { fetchDurationView } from './fetch-metrics.ts';
import { fetchSpans } from './fetch-spans.ts';

/**
 * Starts OpenTelemetry for the womp whose package.json is at `manifestUrl`,
 * named and versioned from it. Traces, metrics and what `log` logs go to
 * OTEL_EXPORTER_OTLP_ENDPOINT, configured by the standard OTEL_* variables,
 * such as OTEL_EXPORTER_OTLP_HEADERS for credentials. Outgoing fetches are
 * traced; `requestSpans` traces incoming requests.
 *
 * Call it before creating meters: a meter taken before the SDK starts never
 * records. Returns a function that sends what is pending and stops.
 */
export function startTelemetry(manifestUrl: URL): () => Promise<void> {
  const { name, version } = readManifest(manifestUrl);
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({ 'service.name': name, 'service.version': version }),
    instrumentations: [fetchSpans()],
    views: [fetchDurationView],
  });
  sdk.start();
  return () => sdk.shutdown();
}

function readManifest(url: URL): { name: string; version: string } {
  const manifest = JSON.parse(readFileSync(url, 'utf8')) as { name?: unknown; version?: unknown };
  if (typeof manifest.name !== 'string') throw new Error(`${url.pathname} has no name`);
  return {
    name: manifest.name,
    version: typeof manifest.version === 'string' ? manifest.version : 'unknown',
  };
}
