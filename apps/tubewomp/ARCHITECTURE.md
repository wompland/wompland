# TubeWomp architecture

TubeWomp routes and transforms web content, in the spirit of Yahoo Pipes. A
**pipe** is a graph of **blocks** joined by **edges**. Values flow from source
blocks through transformer blocks to publish blocks, and each publish block
serves its result at a stable URL.

Example pipe: a blogroll page URL → scrape links → discover each site's feed →
build an OPML subscription list → publish at `/p/<username>/my-blogroll.opml`.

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
interface TextDocument {
  url?: Url;
  text: string;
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
  text: TextDocument;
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
  discoveredFeeds?: DiscoveredFeeds; // answers from earlier runs
}

/** A transformer chosen by a block, with that block's config. */
interface Step {
  transformer: TransformerId;
  config: unknown;
} // config parsed by the transformer's schema
```

First transformers:

| Transformer     | In → Out                 | Config                             |
| --------------- | ------------------------ | ---------------------------------- |
| `fetch`         | url → html or text       | format to read the page as         |
| `links`         | html → url list          | optional CSS scope                 |
| `xpath-links`   | html or xml → url list   | XPath expression, input format     |
| `column-links`  | text → url list          | separator, header, column, filters |
| `discover-feed` | url → subscription       | none                               |
| `opml`          | subscription list → opml | list title                         |

`discover-feed` reads `<link rel="alternate">` on the page, then on the site's
front page. Many sites have a feed that no page names, so it then tries
`/rss.xml`, `/feed`, `/index.xml` and `/feed.xml`, and takes the first that is a
feed. In a sample of 400 sites from nownownow.com, 167 named no feed on the page
listed, and this found one for 58 of them.

A feed behind permanent redirects (301 or 308) gets the address they lead to, as
in RiverWomp. A temporary redirect changes nothing. A linked feed that answers
410 Gone counts as no link, so the search goes on.

`discover-feed` remembers its answers in the `discovered_feeds` table: a feed for
5 to 9 days, and a site without one for 1 to 3. The time is random for each
site, so a list looked up in one run does not expire all at once. A page or feed it could not read
is tried again in the next run, so a long list fills in over several runs. A
`run-all` run looks everything up again. It finds the link with htmlparser2,
which reads tags in order, because building a jsdom document for each of
thousands of pages takes most of a run's CPU. The other transformers need a DOM.

**Broken feeds.** With `RIVERWOMP_URL` set, `server/feed-check.ts` asks RiverWomp at
startup and once a day which feeds in published OPML lists are broken, through the
`POST /api/problems` that OpmlWomp uses. It asks only about published lists, since
those are public already. For a feed that is failing or gone, it forgets where the
feed was found, so the next time a pipe looks the site up, the search starts over. It
also records the feed in `broken_feeds`. `discover-feed` passes over a recorded feed
that it cannot read either, and the record goes once it reads the feed. The record has
to outlast the report: RiverWomp knows only feeds that a public river's list names, so
a feed that left the list would otherwise come back. When RiverWomp does not
answer, that is logged and nothing changes until the next day.

`column-links` reads a tab- or comma-separated table (`core/table.ts`) and
lists the URLs in one column. A row is kept when it passes every filter, each a
column, a comparison (`is`, `is not`, `contains`, `at least`, `at most`) and a
value. Filtering matters for long tables: a map block runs 8 items at a time,
and a run has 30 minutes.

Code transformers (JavaScript/TypeScript) come later, as a transformer whose
config is code.

## Pipes

```ts
/** A step block that stops when unchanged can halt the blocks after it. */
interface StepBlock {
  id: BlockId;
  step: Step;
  stopWhenUnchanged: boolean; // false when a saved pipe lacks it
  position: XY;
}

type Block =
  | { id: BlockId; type: 'source'; value: Value; position: XY }
  | ({ type: 'transform' } & StepBlock)
  | ({ type: 'map' } & StepBlock)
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

A publish slug is unique among one owner's pipes. `GET /p/:owner/:slug`
serves the last successful result with its format's content type, where
`:owner` is the username of the pipe's owner, or their account id until they
pick one. Two people can publish the same slug.

**Usernames change.** AuthWomp owns usernames and lets people change them, so
pipes belong to account ids and the `usernames` table only maps names to them.
Each signed-in request brings the person's username and when AuthWomp confirmed
it, so a rename arrives when they next open TubeWomp. Their newest name is the current one. Their account id and their
earlier names answer 301 to it, until someone else is confirmed later as the
holder of an earlier name. Redirects may be cached for a day only, since a name
can change hands.

## Triggers and runs

A trigger says when a pipe runs. Every pipe can also be run by hand from the
admin, so manual runs need no trigger entry.

```ts
type Trigger =
  | { type: 'schedule'; everyMinutes: number }
  | { type: 'request'; maxAgeSeconds: number }; // GET /p/:owner/:slug reruns when the last run is older
// Later: { type: 'rsscloud'; feedUrl: Url }, run when the feed's cloud pings us.

type RunCause = 'manual' | 'run-all' | Trigger['type']; // run-all: the editor's Run all button

type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped'; // stopped: by a person
interface Run {
  id: RunId;
  pipeId: PipeId;
  cause: RunCause;
  status: RunStatus;
  pipeFingerprint?: Fingerprint; // of the pipe's blocks without positions, and its edges; absent on old runs
  blockDefinitions?: Record<BlockId, Fingerprint>; // of each block and what feeds it; absent on old runs
  startedAt?: string;
  finishedAt?: string;
  error?: string; // why the whole run failed, e.g. an invalid pipe or no time left
  blocks: Record<BlockId, BlockResult>; // per-block output or error, for preview in the editor
}
/** A stable hash of a JSON value, whatever its key order. */
type Fingerprint = string;

interface BlockOutputs {
  outputs: Record<PortName, Value>;
  fingerprint: Fingerprint; // of outputs
  warnings?: string[];
}
type BlockResult =
  | ({ status: 'succeeded' } & BlockOutputs)
  | ({ status: 'unchanged' } & BlockOutputs) // a stopping block gave the outputs it gave before
  | ({ status: 'reused' } & BlockOutputs) // the run started after it and kept an earlier result
  | { status: 'failed'; error: string }
  | { status: 'skipped' } // an upstream block failed
  | { status: 'halted' }; // an upstream block was unchanged
```

Each trigger type has one dispatcher that turns its events into run requests.
The runner runs one pipe at a time per pipe: a request that arrives while the
pipe is running joins that run instead of starting another. The engine runs
blocks in topological order and records each block's result; a block whose
upstream failed or was skipped is skipped. A run succeeds when every block
succeeded, was unchanged, was reused or was halted. Each publish block that succeeded
stores its body, even when another branch failed.

**Stopping when unchanged.** A transform or map block with
`stopWhenUnchanged` compares the fingerprint of its outputs with the one it
gave in the previous comparable run: the pipe's newest succeeded run with the
same `pipeFingerprint`. When they match, the block is `unchanged` and every
block downstream of it is `halted`; blocks on other branches still run. A
halted publish block keeps its last body. Editing a block or an edge changes
the pipe fingerprint, so an edit never halts on state from before it; moving a
block does not. A failed run is not comparable, so a body it failed to publish
is retried. The editor's Run button obeys the option like any trigger; its Run
all button starts a `run-all` run, which ignores it and runs every block. The engine stays pure: the runner looks
up the previous fingerprints and passes them in.

**Running from a block.** `POST /api/pipes/:id/runs?from=:block` runs that block
and every block downstream of it, and gives the others the status `reused` with
what they gave in the pipe's newest complete run: one that succeeded and halted
nothing. This rebuilds a list without looking up its feeds again. Every reused
result comes from that one run, so the new run is as comparable as any other.
A block is reused only if its definition and what feeds it are the same as in
that run; otherwise the request answers 409. The run ignores
`stopWhenUnchanged`, but still uses remembered feeds. A reused publish block
is not published again. The editor sends its draft to `POST
/api/pipes/:id/starts` to learn which blocks a run could start from.

**Progress.** A run can take minutes, so `POST /api/pipes/:id/runs` starts one
and answers 202 at once. `GET /api/pipes/:id/run-progress` tells how far it has
got: each block's status, and for a map block the items done and dropped. It is
null when the pipe is not running. The runner keeps progress in memory, and the
admin polls it every second while a run is under way. A page opened during a
run picks it up, whatever started it.

**Run log.** `GET /api/pipes/:id/run-log?after=:seq` gives what the pipe's newest
run did, line by line: each block's start and result, and what became of each
item of a map block. The runner keeps the newest 1,000 lines of each pipe in
memory, until the next run or a restart. They can hold whole URLs, so only the
pipe's owner sees them and they are not sent to OpenTelemetry. The editor shows
them with socklog's viewer and controls, fed by polling.

**Ending early.** `POST /api/pipes/:id/stop` stops a run, and one that takes 30
minutes fails. Either way the running block fails, saying how far it got, and
the blocks after it are skipped, so a partial list is never published over a
full one. The feeds found so far are remembered, so the next run carries on from
there. A restart ends runs too, and they are marked as failed at startup. A
request to `/p/:owner/:slug` waits at most 5 minutes for a run, then serves the
last body.

**Freshness.** A request trigger compares `maxAgeSeconds` with the pipe's last
finished run, not with the published body's updated time, since a halted run
leaves the body as it was. A slug that has never been published always runs.
`GET /p/:owner/:slug` sends an `ETag` (a hash of the body) and `Last-Modified` (when
the body last changed), and answers `If-None-Match` and `If-Modified-Since`
with 304.

**Telling readers.** A published OPML list names the rssCloud server at
rpc.rsscloud.io in its `source:cloud`. When a run changes the list's body, the
runner pings that server through `@wompland/rsscloud`, which fetches the list
and tells its readers. A run that gives the same body sends no ping: the
server's fetch can itself start a run of a pipe with a request trigger, so
pinging every run would never end. The server has a public log, which shows the
list's address. A list published before this existed names the server once a run
publishes it again. `GET /p/:owner/:slug` also names the same server as the
list's WebSub hub in a `Link` header, and the one ping reaches both kinds of
reader. The header is written for each request, so its `self` address follows a
rename. Without an `APP_URL` that the internet can reach, lists name
no server and nothing is pinged.

**Public addresses only.** A pipe fetches whatever URL its owner types, so
`server/public-fetch.ts` fetches with `@wompland/outbound`, which refuses
private, loopback, link-local and other special addresses. Otherwise a pipe
could read the server's metadata service or the containers beside it. It checks
the address of every connection, so a redirect or a name that resolves to a
private address is refused too. This also holds in open mode, where a pipe
cannot read a site on `localhost`. Reading a page fails once it passes 8 MB, so
no page can fill the server's memory.

**Polite crawling.** `server/polite-fetch.ts` wraps the fetch the runner uses.
Every request sends `TubeWomp/<version> (+https://tube.wompland.com)` and
times out after 15 seconds. Before each request it reads the site's
robots.txt (`server/robots.ts`, RFC 9309, product token `TubeWomp`) and keeps
it for a day. A path robots.txt disallows is refused. A robots.txt that
answers 429, 5xx or not at all refuses every path and is asked for again on
the next request. Any other 4xx allows everything. It follows redirects
itself, so each hop meets its own site's robots.txt. A `Crawl-delay` spaces
the requests to that origin, across runs. When the wait would pass a minute,
the request fails at once instead of holding up the run.

## Modules

```
packages/domain/src/       format value types (Url, HtmlDocument, Rss2Feed, ...)
apps/tubewomp/src/
  core/                    pure: formats, transformers, pipe validation, engine
  server/                  Hono API, node:sqlite store, trigger dispatchers, /p/:owner/:slug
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
JSON, and the owner), `runs` (with the pipe fingerprint and block definitions), `published` (pipe, slug, content
type, body, run, updated time), `usernames`, `discovered_feeds`, and `http_cache`.
`migrations.ts` holds the numbered migrations, which `@wompland/sqlite` runs. A database from
before they had numbers first gets its missing columns from `unnumbered-database.ts`. The store
parses runs stored before fingerprints existed by computing them from their outputs.
Pipes stored before owners existed belong to `local`.

## HTTP caching

The server wraps the `fetch` it hands to the runner, so `core` never sees the
cache. A GET for a URL in `http_cache` sends `If-None-Match` and
`If-Modified-Since`. A 304 comes back to the transformer as a 200 with the
cached body, and its `url` is where the page ended up after redirects, so
relative links still resolve. A 200 that carries an `ETag` or `Last-Modified`
is stored (requested URL, final URL, validators, content type, body). A request
with `cache: 'no-store'` goes around the cache, as discover-feed's do. Pages that no
pipe has asked for in 30 days are deleted at startup and once a day.

## Admin access

The admin and `/api/*` sign in with AuthWomp through `@wompland/oidc-client`,
when its settings are present. TubeWomp keeps no users of its own.
AuthWomp decides who may use it, from the groups an admin chose for it there,
and TubeWomp asks again as they use it. Signing out of AuthWomp or of any womp
signs them out here too. Someone who loses access cannot
open the admin, but their schedules still run and their published URLs still
work.

Each pipe has an owner, the `sub` of the account that made it. `/api/*`
shows and changes only the signed-in person's pipes, and answers 404 for
someone else's, so a pipe id reveals nothing. Schedules still see every pipe.
Published URLs carry the owner's username, `/p/<username>/<slug>`, so each
person's slugs are their own and `GET /api/me` tells the admin which name to
use. In open mode everyone is the one owner `local`. Without the
settings, TubeWomp refuses to start unless `TUBEWOMP_OPEN=1` opens the admin
and `/api/*` to anyone, for local use, so a lost `.env` on the server cannot
leave them open. Published URLs under
`/p/` are always public.

Someone already signed in to AuthWomp is signed in when they open TubeWomp,
with no "Sign in" click, through the client's silent sign-in. Their browser
makes a round trip to AuthWomp with `prompt=none` at each page load without a
session. Visitors AuthWomp does
not know see the homepage, and crawlers always get it with a 200. Published
URLs, `/health`, `/favicon.svg` and `/shared/*` come before sign-in in
`createApp`, so they are never redirected. The built files of the admin are
public too, because the homepage uses its style sheet, fonts and logo.

`/api/*` refuses changes that a page of another origin sends, with Hono's
`csrf` middleware, and no request body can be over 4 MB. The admin and the
homepage have a Content Security Policy that lets them run only TubeWomp's own
scripts, and no other site can frame them. Published pages are on the same
origin and may hold scripts from any site a pipe read, so they are served in a
sandbox: their scripts run without the origin, and cannot reach `/api/*` as the
person who looks at the page.

Other womps can ask for a person's published OPML lists at
`GET /shared/opml-lists`, as RiverWomp does to offer them as rivers. The asking
womp sends a token that AuthWomp made for TubeWomp, with the scope
`tubewomp.titles.read`, and TubeWomp checks it against AuthWomp's published keys.
The answer holds only titles, slugs and URLs that are public already.

The admin's header has a menu of every womp the person may use, from
`/auth/apps`. Below them it shows who is signed in, from `/auth/me`, with a
sign-out button that signs the person out of WompLand too. When the session
ends, a load sends the browser to sign in again and comes back to the same
page. A change answers with an error instead, so an unsaved pipe is not lost.

## Telemetry

`@wompland/telemetry` sends traces, metrics and logs over OTLP when
`OTEL_EXPORTER_OTLP_ENDPOINT` is set:

- A span for each request, named after the route that answered.
- A `run pipe` span for each run, with `tubewomp.pipe.id`,
  `tubewomp.run.cause` and `tubewomp.run.status`. The fetches a run makes
  nest under it, without their query strings, so a scheduled run is one trace
  too.
- `tubewomp.runs`, counted by cause and status, and `tubewomp.run.duration`
  in seconds.
- A log line for each run, linked to its trace: an error when the run failed,
  a warning when it dropped items (`tubewomp.run.dropped_items`). Startup and
  unexpected errors are logged too. `log` takes out email addresses and URL
  query strings.

On SIGTERM, TubeWomp gives open requests 3 seconds and pending telemetry 5, then
closes its database and exits, before Docker would kill it. A run cut short that
way is marked as failed at the next start.

## Deploy

A `Dockerfile` builds a release tag into an image that runs `node
src/main.ts` with the built admin, and keeps the database in a volume at
`/data`. GitHub Actions builds each release tag into
`ghcr.io/wompland/tubewomp:<version>`, and `scripts/deploy-app` runs it on web01
as a Dockge stack behind Caddy at tube.wompland.com, checking `GET /health`.
`deploy/README.md` covers the one-time server setup.
