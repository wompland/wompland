# @wompland/rsscloud

Tells the rssCloud server at https://rpc.rsscloud.io when a document that a womp
publishes has changed, so readers hear of it at once instead of at their next poll.

```ts
import { rssCloudFor } from '@wompland/rsscloud';

const cloud = rssCloudFor('https://opml.wompland.com', userAgent);
cloud?.announceChange('/l/ann/blogs.opml');
```

- `rssCloudFor` gives `undefined` when the internet cannot reach the womp, as in
  development.
- `pleaseNotifyUrl` is where readers ask to be told. A document names it in a
  `source:cloud` element, whose XML namespace is `https://source.scripting.com/`.
- `linkHeader` gives the `Link` header to serve a document with. It names the same
  server as the document's WebSub hub, so WebSub readers hear of changes too.
- `announceChange` returns at once. It logs a failure and does not try again. The
  server fetches the document after each call and tells readers only when its content
  has changed. One call reaches both rssCloud and WebSub readers.
- `rssCloudAt` uses another rssCloud server, for tests.
