# TubeWomp architecture

TubeWomp routes and transforms web content, in the spirit of Yahoo Pipes. A
**pipe** is a graph of **blocks** joined by **edges**. Values flow from source
blocks through transformer blocks to publish blocks, and each publish block
serves its result at a stable URL.

Example pipe: a blogroll page URL → scrape links → discover each site's feed →
build an OPML subscription list → publish at `/p/my-blogroll.opml`.

## Formats

A **format** is a kind of value that can travel along an edge. The value
shapes are types only, so they live in `@wompland/domain`, where other womps
can share them. Runtime code for each format (parse, serialize, content type)
lives in TubeWomp's format registry.

```ts
// @wompland/domain
type Url = string & { readonly __brand: 'Url' };

interface HtmlDocument {
  url: Url;
  html: string;
}
interface MarkdownDocument {
  url?: Url;
  markdown: string;
}
interface XmlDocument {
  url?: Url;
  xml: string;
}

interface FeedItem {
  title?: string;
  link?: Url;
  id?: string;
  summary?: string;
  published?: string;
}
interface Rss2Feed {
  title: string;
  link: Url;
  description: string;
  items: FeedItem[];
}
interface AtomFeed {
  title: string;
  id: string;
  link?: Url;
  updated: string;
  items: FeedItem[];
}

/** One line of an OPML subscription list. */
interface Subscription {
  title: string;
  feedUrl: Url;
  siteUrl?: Url;
}
interface OpmlSubscriptionList {
  title: string;
  subscriptions: Subscription[];
}
```

```ts
// apps/tubewomp: one registry entry per format
interface FormatValues {
  url: Url;
  html: HtmlDocument;
  markdown: MarkdownDocument;
  xml: XmlDocument;
  rss2: Rss2Feed;
  atom: AtomFeed;
  subscription: Subscription;
  opml: OpmlSubscriptionList;
}
type FormatId = keyof FormatValues;

interface FormatSpec<F extends FormatId> {
  label: string;
  /** A format that this one can stand in for, e.g. rss2 → xml. */
  parent?: FormatId;
  contentType: string;
  schema: z.ZodType<FormatValues[F]>; // parses values in request bodies and stored runs
  serialize(value: FormatValues[F]): string; // body served by a publish block
  parse(body: string, url?: Url): FormatValues[F];
}

/** A port carries one value or a list of values of one format. */
interface PortType {
  format: FormatId;
  list: boolean;
}

/** A value in flight. Stored as JSON in run results. */
type Value = {
  [F in FormatId]:
    | { format: F; list: false; data: FormatValues[F] }
    | { format: F; list: true; data: FormatValues[F][] };
}[FormatId];
```

**Edge rule.** An edge from output type `O` to input type `I` is valid when
`O.format` is `I.format` or a descendant of it (rss2, atom and opml descend
from xml), and `O.list` equals `I.list`. The editor uses this rule to refuse bad
edges; the engine re-checks it before a run. Lists are processed by iteration
blocks (below), never implicitly. When an edge joins a format to its ancestor,
the engine converts the value by serializing it and parsing the body as the
ancestor, so an rss2 feed arrives at an xml port as an XML document.

## Transformers

A **transformer** is a built-in operation, such as the XPath transformer. It
declares a config schema and, from a config, its input and output ports. The
admin's Transformers page lists them. A pipe block picks a transformer and
holds its own config for it.

```ts
/** Registered in a Record keyed by TransformerId. */
interface Transformer<C> {
  label: string;
  description: string;
  configSchema: z.ZodType<C>; // also rendered as the block's config form
  defaultConfig: C; // a new block's config, and the one the catalog shows ports for
  ports(config: C): {
    inputs: Record<PortName, PortType>;
    outputs: Record<PortName, PortType>;
  };
  run(
    inputs: Record<PortName, Value>,
    config: C,
    context: RunContext,
  ): Promise<Record<PortName, Value>>;
}

interface RunContext {
  fetch: typeof fetch;
  signal: AbortSignal;
}

/** A transformer chosen by a block, with that block's config. */
interface Step {
  transformer: TransformerId;
  config: unknown;
} // config parsed by the transformer's schema
```

First transformers:

| Transformer     | In → Out                 | Config                                |
| --------------- | ------------------------ | ------------------------------------- |
| `fetch`         | url → html               | none                                  |
| `links`         | html → url list          | optional CSS scope                    |
| `xpath-links`   | html or xml → url list   | XPath expression, input format        |
| `discover-feed` | url → subscription       | none (reads `<link rel="alternate">`) |
| `opml`          | subscription list → opml | list title                            |

Code transformers (JavaScript/TypeScript) come later, as a transformer whose
config is code.

## Pipes

```ts
type Block =
  | { id: BlockId; type: 'source'; value: Value; position: XY }
  | { id: BlockId; type: 'transform'; step: Step; position: XY }
  | { id: BlockId; type: 'map'; step: Step; position: XY }
  | { id: BlockId; type: 'publish'; slug: Slug; position: XY };

interface Edge {
  id: EdgeId;
  from: { block: BlockId; port: PortName };
  to: { block: BlockId; port: PortName };
}

interface Pipe {
  id: PipeId;
  name: string;
  blocks: Block[];
  edges: Edge[];
  triggers: Trigger[];
}
```

A source has no inputs; a publish block has one input, `in`, that takes one
value (not a list) of any format, and no outputs. Its block result records the
value it received under `in`.

**Iteration blocks** run a step over a list. A `map` block takes a step with
one input and one output, `X → Y`, and has ports `in: X list → out: Y list`.
The example pipe maps `discover-feed` over the scraped URL list. An item whose
step fails is dropped, and the block's result lists it in `warnings`. `filter` and
`reduce` blocks join the union later; `filter` needs predicate transformers
first.

A publish slug is unique across all pipes. `GET /p/:slug` serves the last
successful result with its format's content type.

## Triggers and runs

A trigger says when a pipe runs. Every pipe can also be run by hand from the
admin, so manual runs need no trigger entry.

```ts
type Trigger =
  | { type: 'schedule'; everyMinutes: number }
  | { type: 'request'; maxAgeSeconds: number }; // GET /p/:slug reruns when the result is older
// Later: { type: 'rsscloud'; feedUrl: Url }, run when the feed's cloud pings us.

type RunCause = 'manual' | Trigger['type'];

type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
interface Run {
  id: RunId;
  pipeId: PipeId;
  cause: RunCause;
  status: RunStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string; // why the run failed before any block ran, e.g. an invalid pipe
  blocks: Record<BlockId, BlockResult>; // per-block output or error, for preview in the editor
}
type BlockResult =
  | {
      status: 'succeeded';
      outputs: Record<PortName, Value>;
      warnings?: string[];
    }
  | { status: 'failed'; error: string }
  | { status: 'skipped' };
```

Each trigger type has one dispatcher that turns its events into run requests.
The runner runs one pipe at a time per pipe: a request that arrives while the
pipe is running joins that run instead of starting another. The engine runs
blocks in topological order and records each block's result; a block whose
upstream did not succeed is skipped. A run succeeds when every block did. Each
publish block that succeeded stores its body, even when another branch failed.

## Modules

```
packages/domain/src/       format value types (Url, HtmlDocument, Rss2Feed, ...)
apps/tubewomp/src/
  core/                    pure: formats, transformers, pipe validation, engine
  server/                  Hono API, node:sqlite store, trigger dispatchers, /p/:slug
  admin/                   Vite + React + React Flow + daisyUI (wompland-tubewomp theme)
```

`core` has no I/O except the `fetch` passed in its `RunContext`. `server`
parses every database row and request body at the boundary with zod and hands
`core` typed values.

Transformers parse HTML with jsdom, which runs only in Node, so the admin
loads only `core/ports.ts` and `core/formats/index.ts` at runtime (an ESLint
rule enforces this). It asks `POST /api/analyze` for each block's ports and the
pipe's issues, and applies the edge rule itself.

## Storage

SQLite through `node:sqlite`: tables `pipes` (blocks, edges and triggers as
JSON), `runs`, and `published` (slug, pipe, content type, body,
run, updated time).

## Admin access

For local testing, `TUBEWOMP_ADMIN_PASSWORD` protects the admin and `/api/*`
with HTTP Basic auth. Before launch this moves to the shared WompLand OpenID
Connect server. Published URLs under `/p/` are public.
