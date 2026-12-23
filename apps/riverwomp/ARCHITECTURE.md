# RiverWomp architecture

RiverWomp reads feeds and shows their newest posts first. A **river** is one
person's page for one OPML list. People manage their rivers behind sign-in, and
everything a river shows is public.

## Who follows what

The `rivers` table is the only record of who follows which OPML URL. The
poller's `lists` table is derived from it: a list exists while at least one
river names its URL. Two people with the same URL share one list, its feeds and
their posts, so the list is fetched once and stays until the last of them
deletes their river.

`Poller.syncLists()` keeps the two in step. It runs at startup and after every
change to a river. A list that is new is fetched at once, and the others keep
their schedule.

## What a river shows

A river shows its list's newest posts, however old they are, up to
`RIVER_MAX_ITEMS` (300). `/api/river` and the FeedLand calls share that limit.
Posts are deleted `ITEM_TTL_DAYS` (30) after they were published, so a river
never reaches further back than that.

A visitor can pick one of the list's **folders** and see the newest posts from
its feeds alone. The limit applies to those posts, so a quiet folder shows ones
that the whole river has no room for.

- A folder is a titled outline at the top of the list. Everything beneath it is
  in it, at any depth. An untitled outline is no folder, and what it holds counts
  as being at the top.
- An included list at the top is a folder too. Its title is the include's own, or
  the included document's, or else its host name. Folders inside an included
  document are ignored.
- Folders with the same title are one. A feed is in every folder that names it,
  though the river and the blogroll show it once.

`flattenList` works folders out when a list is read, and `list_feeds` keeps them
with each feed. Only the river page and `/api/river` know of them. The
blogroll, the embeds and the FeedLand calls do not.

## What names a post

A post is known by its feed's URL and its guid. The guid is never shown as a
link, so it keeps numeric references such as `&#038;` as the feed wrote them,
while links have them decoded. Decoding a guid would bring stored posts back
as new.

## What is broken

`POST /api/problems` takes `{"urls": [...]}` and answers with the problems of
those addresses, as `Problem` in `src/types.ts`. OpmlWomp asks it about the
feeds on a list. Whether RiverWomp follows that list does not matter, only whether
it knows the address. A healthy address and an unknown one are both left out.

- A **failing** feed or list has failed its last five checks. RiverWomp waits for
  five so that one bad hour at a site is not reported.
- A **gone** one answered 410, which is reported at once.
- A feed that **moved** with a permanent redirect is reported with its new
  address, even when it is healthy there. An alias that only decodes the
  references in an address, such as `&#038;`, is no move.
- A feed that no list names is not checked, so its old failures are not
  reported.
- An included list fails when its own document cannot be fetched or read, never
  because of the feeds in it. Each list that includes it keeps its own row, and
  the newest check decides. An include that a list check had no time for counts
  neither way.
- `failing_since` is when a run of failures began. It is null for a run that was
  under way before RiverWomp recorded it, until the address recovers.

One address can be known both as a feed and as a list, so each problem says how
RiverWomp read it, in `readAs`.

The call needs no sign-in. For a feed it gives what `/getfeed` gives, and when
the failure began. For a list it also gives the error of its last check, which
no other call does, to anyone who has the list's address.

## Feed icons

RiverWomp fetches the icons of feeds and serves them itself, so no page tells another
service what its visitor reads. `site_icons` holds one icon for each site. A feed's site
is the origin of the page the feed names, or of the feed when it names none (`siteOf`).

`IconKeeper` makes the table match the feeds on the lists and asks for what is due: one
site at a time, at most ten in 15 seconds, apart from the feed checks. After an upgrade a
few hundred sites take about ten minutes. It asks the site for `/favicon.ico`, and
DuckDuckGo's icon service only when the site has none there. So the service hears from the
server, never from a visitor, and only of some sites.

- An icon is asked for again after 30 days, and a site without one after 7.
- A failure keeps the icon there is, and is tried again after an hour, then more rarely, up
  to a day.
- Icons go with the last listed feed of their site.
- Only PNG, ICO, GIF, JPEG and WebP up to 200 KB are kept, judged by their bytes.

`GET /api/icon?url=<feed URL>` answers 200 with the image, 204 when the site has none, 202
when RiverWomp does not know yet, and 404 for a feed that is on no list.
`src/http/icons.ts` is the one place that decides who may see an icon. The elements show a
neutral icon for anything but an image.

## Addresses

| Path                                      | What it serves                                           |
| ----------------------------------------- | -------------------------------------------------------- |
| `/`, `/rivers/*`                          | Your rivers, and the forms that change them              |
| `/r/<username>/`                          | A person's rivers                                        |
| `/r/<username>/<slug>/`                   | The river page, or one folder of it with `?folder=`      |
| `/api/river?url=`                         | What the river page's element shows, also per folder     |
| `/api/icon?url=`                          | The icon of a feed's site, for a feed on a list          |
| `POST /api/problems`                      | What is wrong with the feeds and lists at given URLs     |
| `/r/<username>/<slug>/blogroll`           | Its feeds, by which was updated last                     |
| `/r/<username>/<slug>/embed`              | The markup that puts its blogroll or river on a site     |
| `/r/<username>/<slug>/river.json`         | The same body as `/getriverfromopml` for its list        |
| `/r/<username>/<slug>/blogroll.json`      | The same body as `/getfeedlistfromopml` for its list     |
| `/getriverfromopml?url=` and its siblings | The calls FeedLand's clients make, for any list in use   |
| `/embed`                                  | How to embed the elements: `docs/EMBED.md` as a page     |
| `/static/client/*`                        | The elements that other sites embed; see `docs/EMBED.md` |
| `/_ws/`                                   | The websocket that tells blogrolls about new posts       |

Rivers belong to the AuthWomp account id, never to the username. RiverWomp
learns the username from each signed-in request, and an old one redirects to
the same page under the new one. An unknown name and a person without rivers
both give a 404, so the pages never confirm that an account exists.

`createApp` registers the public routes first, then sign-in, then the pages
that need it. A route added after sign-in is private unless someone moves it.

Someone already signed in to AuthWomp is signed in when they open RiverWomp,
with no "Sign in" click, through the client's silent sign-in. Signing out of
AuthWomp or of any womp signs them out here too. To sign someone in, their browser
makes one round trip to AuthWomp with `prompt=none`. Visitors AuthWomp does
not know see the homepage until they sign in there, and crawlers always get it with a 200. Page loads
that reach sign-in are redirected, and so are the embed guide and the public
pages that show a river, a blogroll, its embed snippets or a person's rivers,
once they know the river or person exists. Their JSON, the API, the assets and
a 404 never are, and neither is a page loaded in a frame.

Public pages are the same for everyone, so caches and embeds can share them.
Every page but the homepage has both the app menu and a "Sign in" link in its
header, and `src/client/app-menu.ts` shows the one that fits, from
`/auth/me`.

## Code

- `src/db`: SQLite. `Store` gives one repository per table or concern, and
  `schema.ts` holds the migrations. Add new ones to the end.
- `src/poll`, `src/parse`: check lists and feeds when they are due, and read
  OPML, RSS, Atom and JSON Feed.
- `src/push`: rssCloud and WebSub subscriptions, when `APP_URL` is reachable.
- `@wompland/outbound` is the only way to fetch an address that a person or a
  feed supplied. It refuses private networks.
- `src/icons`: finds the icon of each feed's site and keeps it.
- `src/opml-lists.ts`: asks OpmlWomp and TubeWomp for a person's lists, at addresses
  from RiverWomp's own settings. `@wompland/oidc-client` gets a token for each womp and
  sends it only there.
- `src/river-draft.ts`: turns the form into a river to save, or says what is
  wrong with each field.
- `src/http`, `src/ui`: routes, and the pages they serve as Hono `html`.
- `src/client`: the styles and the scripts for the app menu, the folder menu and
  copying code, which Vite builds into `dist/`.
- `public/client`: the embedded elements. Browsers on other sites load them as
  they are, so they never depend on the build.

## Safety

Feeds are untrusted. The server sanitizes every post against an allowlist, and
the river page accepts markup only through the `river` Trusted Types policy.
Every page has a strict Content Security Policy, set in `src/http/csp.ts`.
Forms accept posts only from RiverWomp's own origin.

## Telemetry

`@wompland/telemetry` sends traces, metrics and logs over OTLP when
`OTEL_EXPORTER_OTLP_ENDPOINT` is set. They cover what people do: each request
is a span, with the fetches made to answer it, and each error is logged.

Checks of lists and feeds are not traced, even when a request starts them.
There are thousands an hour, and the database already keeps each feed's last
error. `src/index.ts` passes them through `untraced`.
