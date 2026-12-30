# @wompland/client-address

Finds the address that a request came from, for limits on how often one client may try something.

```ts
import { clientAddressResolver } from '@wompland/client-address';

const addressOf = clientAddressResolver(config.trustProxy);
app.post('/login', (c) => limitTries(addressOf(c)));
```

Pass `true` only when a reverse proxy that adds to `X-Forwarded-For` is in front of the womp.
Otherwise any client could name an address of its choice.
