# @wompland/shutdown

Stops a womp when Docker asks, without cutting off its requests.

```ts
import { onShutdown } from '@wompland/shutdown';

onShutdown({ server, stopWork: () => poller.stop(), stopTelemetry, store });
```

On SIGTERM or SIGINT it:

1. takes no new requests, gives open ones 3 seconds, and waits for `stopWork`
2. gives `stopTelemetry` 5 seconds to send what is pending
3. closes `store` and exits.

Without `stopWork` that takes at most 8 seconds, and Docker kills a container after 10. A womp whose
`stopWork` can take longer than 3 seconds needs a deadline of its own there, and a longer
`stop_grace_period`.
