# @wompland/outbound

The way a womp fetches an address that a person or a feed supplied.

```ts
import { decodeBody, outboundFetchFor, readLimited } from '@wompland/outbound';

const fetch = outboundFetchFor({ allowPrivateNetworks: false });
const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
const bytes = await readLimited(response, 4 * 1024 * 1024);
const text = decodeBody(bytes, response.headers.get('content-type') ?? '');
```

- `outboundFetchFor` gives a `fetch` that refuses private, loopback and other
  special addresses. It checks each address it connects to, after DNS and on
  every redirect, so neither a public name for a private address nor a redirect
  gets past it. `allowPrivateNetworks: true` turns that off, for local
  development only.
- `readLimited` reads a body until it passes a size, then throws
  `ResponseTooLarge`.
- `decodeBody` finds the charset in the content type, then in the XML
  declaration, and otherwise uses UTF-8.
- `describeNetworkError` gives the reason behind a "fetch failed".
