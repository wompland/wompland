import type { ViewOptions } from '@opentelemetry/sdk-metrics';
import { createDenyListAttributesProcessor } from '@opentelemetry/sdk-metrics';

/**
 * Records how long outgoing fetches take without saying which host each went
 * to. A womp that reads thousands of feeds would otherwise send thousands of
 * series every minute. The spans still name the host.
 */
export const fetchDurationView: ViewOptions = {
  instrumentName: 'http.client.request.duration',
  attributesProcessors: [createDenyListAttributesProcessor(['server.address', 'server.port'])],
};
