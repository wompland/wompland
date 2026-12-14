# @wompland/telemetry

OpenTelemetry for womps. A womp turns it on by setting
`OTEL_EXPORTER_OTLP_ENDPOINT`, and the SDK reads the other standard `OTEL_*`
variables itself, such as `OTEL_EXPORTER_OTLP_HEADERS` for credentials.

```ts
import { log, requestSpans, startTelemetry } from '@wompland/telemetry';

// Before any meter is created: a meter taken before the SDK starts never records.
const stopTelemetry = startTelemetry(
  new URL('../../package.json', import.meta.url),
);

app.use(requestSpans()); // before every route

log.error('Could not reach the provider', error);
```

- `startTelemetry(manifestUrl)` names the service and its version from the
  womp's `package.json`, traces outgoing `fetch` calls without their query
  strings, and returns a function that sends pending telemetry and stops. Call
  it on SIGTERM. `http.client.request.duration` covers every host together,
  because a series for each host is too much for a womp that reads thousands of
  feeds. The spans still name the host.
- Only fetches made for a traced request or job are recorded. A womp's
  background work, such as checking feeds on a timer, sends nothing.
- `untraced(work)` runs work that a request starts but does not wait for, so
  that its fetches count as background work too.
- `requestSpans()` is Hono middleware that traces each request and records
  `http.server.request.duration`, named after the route that answered. Spans
  keep only the URL's path, because query strings can carry tokens and codes.
- `log.info`, `log.warn` and `log.error` print to the console and send the same
  line to OpenTelemetry, linked to the active trace. Use them instead of
  `console`, which is not sent; lint enforces this in server code. Email
  addresses, URL query strings and URL credentials are taken out of messages
  and errors. Attributes are not redacted.
