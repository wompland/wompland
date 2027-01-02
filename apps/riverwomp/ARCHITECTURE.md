# RiverWomp architecture

RiverWomp reads feeds and shows their newest posts first. A **river** is one
person's page for one OPML list. People manage their rivers behind sign-in. A
river is public unless its owner makes it private.

## Who follows what

The `rivers` table, and `private_rivers` beside it, are the only record of who
follows which OPML URL. The poller's `lists` table is derived from it: a list exists while at least one
river names its URL. Two people with the same URL share one list, its feeds and
their posts, so the list is fetched once and stays until the last of them
deletes their river.

`Poller.syncLists()` keeps the two in step. It runs at startup and after every
change to a river. A list that is new is fetched at once, and the others keep
their schedule.

## Who may see it

A private river is there for its owner and for the womps that act for them with a token
from AuthWomp. For anyone else, it, its list and its feeds are like ones that do not exist:
every route gives the same answer for both.

`src/db/visibility.ts` is the one place that decides. It answers for a viewer, who is a
person or `ANYONE`:

- **A river** is seen by everyone when it is public, and else by its owner.
- **A list** is seen by whoever sees a river of it, so one that a public and a private river
  share is public.
- **A private OpmlWomp list** is seen by its owner alone, whoever has a river that names it.
- **A feed** is seen by whoever sees a list it is on. An old address of a feed that moved is
  public once a public list has named it.

`seenBy` in `src/http/viewer.ts` puts this in front of a route. It looks as anyone first, so
public answers are the same for everyone and may be cached, and only then finds out who asks.
An answer that needed that is marked `private`, and pages of other sites cannot read it.

`test/private-routes.test.ts` asks every route in the app's own route table about a private
river, as three kinds of strangers, and fails for a route it does not know how to ask.

What else keeps private rivers private:

- **Private rivers get push like public ones.** A private OpmlWomp list does not: it names no
  rssCloud server, and OpmlWomp sends its own notices.
- **Callbacks tell a stranger nothing.** `/rsscloud` echoes a challenge for any address, and ignores
  notifications for those that it did not register.
- **The icon service** is not asked about the sites of feeds that only private rivers use.
- **The websocket goes to everyone,** so it says nothing about such feeds, and a private river's
  blogroll does not update live.
- **`feeds` is shared by everyone,** so what only a private list calls a feed stays in
  `list_feeds`.
- **Logs** name the lists and feeds that are checked, to the operator only. Request logs leave
  out the query.

Anyone who knows the address of a public list can make a river of it, and then sees what RiverWomp
has read from it, also when someone else's private river had it first.

Private rivers have their own table because versions up to 1.10.0 show every row of `rivers` to
anyone. After going back to one of those, private rivers are hidden from their owners too, and the
next upgrade brings them back.

### Private lists

A person can let RiverWomp read their private list at OpmlWomp.
[docs/authorization.md](../../docs/authorization.md#an-app-reading-a-private-list) has the
agreement between the two womps.

**How a list is read.** `ListReader` asks without a token, as for any list. Only when OpmlWomp's own
origin answers 404 does it ask again with RiverWomp's token. A list that is known to be private is
asked for with the token first, and without one when that does not settle it. `OpmlWomp` in
`src/poll/opmlwomp.ts` is the only code that has the token. It sends it to the origin in
`OPMLWOMP_URL` for the address that a river names, never for an include or through a redirect.

**Where it is kept.** The row in `lists` under the list's address is the copy for everyone. What
RiverWomp reads of a private list goes in a row of its own, under a key that is no address, and
`private_lists` says whose it is. So people who name one address each see their own list or none, and
code that looks for the address cannot find a private list by mistake. `visibleList` and
`copyShownBy` choose the copy.

**When it stops being readable.** OpmlWomp's 404 takes the list's feeds from every copy, for a list
that was public too, and for a list that includes it or an address that redirects to it. The feeds and
posts stay for the retention period. `src/list-reading.ts` has what people are told: the same words
for a list that does not exist, is not shared or belongs to someone else, and others for an owner
whose river had it, which keeps the list's title. After any other failure each copy stays as it is.

**A river of one's own private list is always private.** When a public list turns private, so do its
owner's rivers of it, and they stay private when the list is public again. Someone else's public
river of it stays public and shows nothing.

**When it is read.** `POST /api/list-changes` is where OpmlWomp says that a list changed. The list is
read again within 5 seconds, once for many notices. Polling goes on, because a notice can be lost.
Making a river waits up to 5 seconds for the list, so a womp that has just shared one hears at once
whether RiverWomp can read it.

### Rivers that another womp made

[docs/API.md](docs/API.md) describes the API at `/api/rivers`. `src/http/rivers-api.ts` holds its
routes. `made_by` keeps the client id of the womp, and `src/http/maker-name.ts` decides what to
call it.

## What a river shows

A river shows its list's newest posts, however old they are, up to
`RIVER_MAX_ITEMS` (300). `/api/river` and the FeedLand calls share that limit.
Posts are deleted `ITEM_TTL_DAYS` (30) after they were published, so a river
never reaches further back than that.

Under each post is when it was published, as its feed says. A post without a date gets the time
River first saw it, until its feed has an earlier date for it. So does a post dated in the future,
which would stay on top of the river until then. A post with an audio file has a player,
which loads nothing before someone plays it.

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

## How another womp copies the posts

ReaderWomp copies every post of a person's river, a page at a time.
[docs/API.md](docs/API.md#copying-the-posts-of-a-river) says how. `src/db/changes.ts` decides what
comes next.

**Everything has a number.** The table `changes` counts up by one for each change, whatever the clock
does. `items.change_id` is the last change to a post that a reader can see, `list_feeds.joined` is the
one that put a feed on a list, and `removed_items` has one for each removed post. A post is read in
the order of the later of the first two. So whatever happens while a womp reads gets a place after
everything it has read, and a feed that joins a list brings all its posts, and its removals, there. A
cursor holds the numbers that were reached. It has the same size however many feeds join.

**Triggers in the database give the numbers**, not the code that writes. No writer can forget it, and
that includes an older version that runs on the database after a rollback.

**A feed has an id of its own**, because its key is its URL, which changes when it moves. When it
moves to a feed that RiverWomp already has, that one's id stays, and the posts it brings count as
changed.

**A removal is remembered for 30 days** (`REMOVAL_RETENTION_MS`). `changes.removals_forgotten_to` is the
last one that was forgotten. A cursor from before it is refused, and so is one from after `latest`,
which a backup that was put back can cause. Then the reader starts again.

**Authors** are stored as plain text (`src/parse/author.ts`). They are not part of a post's
`content_hash`. When a feed names the author of a post that RiverWomp already has, the post goes to those
who copy it, and is not marked as updated on the river's own pages.

**Full texts** are for who copies the posts. The river's own pages, its JSON and the FeedLand calls
show `description`, which is an excerpt in most WordPress feeds. When the feed has a fuller text, such
as `content:encoded` in RSS, `items.content` has it, sanitized and within the same limits. It is null
when the description is all there is. Like an author, it does not count as an update of the post. A
version from before `content` changes the description alone, and then a trigger removes the full text
it belonged to.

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
no other call does, to anyone who has the list's address. It knows only the
addresses that public rivers use, also when the owner of a private one looks at the list in
OpmlWomp, because the call cannot tell who asks.

## Feed icons

RiverWomp fetches the icons of feeds and serves them itself, so no page tells another
service what its visitor reads. `site_icons` holds one icon for each site. A feed's site
is the origin of the page the feed names, or of the feed when it names none (`siteOf`).

`IconKeeper` makes the table match the feeds on the lists and asks for what is due: one
site at a time, at most ten in 15 seconds, apart from the feed checks. After an upgrade a
few hundred sites take about ten minutes. It asks the site for `/favicon.ico`, and
DuckDuckGo's icon service only when the site has none there and a public list has one of its
feeds. So the service hears from the server, never from a visitor, and only of some sites.

- An icon is asked for again after 30 days, and a site without one after 7.
- A failure keeps the icon there is, and is tried again after an hour, then more rarely, up
  to a day.
- Icons go with the last listed feed of their site.
- Only PNG, ICO, GIF, JPEG and WebP up to 200 KB are kept, judged by their bytes.

`GET /api/icon?url=<feed URL>` answers 200 with the image, 204 when the site has none, 202
when RiverWomp does not know yet, and 404 for a feed that is on no list the caller may see. A
womp asks for a person's private ones with a token. The elements show a neutral icon for
anything but an image.

## Addresses

| Path                                      | What it serves                                           |
| ----------------------------------------- | -------------------------------------------------------- |
| `/`, `/rivers/*`                          | Your rivers, and the forms that change them              |
| `/r/<username>/`                          | A person's public rivers                                 |
| `/r/<username>/<slug>/`                   | The river page, or one folder of it with `?folder=`      |
| `/api/river?url=`                         | What the river page's element shows, also per folder     |
| `/api/icon?url=`                          | The icon of a feed's site, for a feed on a list          |
| `POST /api/problems`                      | What is wrong with the feeds and lists at given URLs     |
| `/api/rivers/*`                           | The API for other womps: `docs/API.md`                   |
| `POST /api/list-changes`                  | Where OpmlWomp says that a list changed                  |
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
the same page under the new one. An unknown name and a person without public rivers
both give a 404, so the pages never confirm that an account exists.

`createApp` registers the public routes first, then sign-in, then the pages
that need it. A route added after sign-in is private unless someone moves it.

Someone already signed in to AuthWomp is signed in when they open RiverWomp,
with no "Sign in" click, through the client's silent sign-in. Signing out of
AuthWomp or of any womp signs them out here too. To sign someone in, their browser
makes a round trip to AuthWomp with `prompt=none` at each page load without a session.
Visitors AuthWomp does not know see the homepage, and crawlers always get it with a 200. Page loads
that reach sign-in are redirected, and so are the embed guide and the public
pages that show a river, a blogroll, its embed snippets or a person's rivers,
once they know the river or person exists. A page of a river that is not there is redirected
too, because it may be the person's own private one, and only going to sign in for those that
exist would give them away. Their JSON, the API, the assets and any other 404 never are, and neither is a page loaded in a frame.

Pages are the same for everyone who may see them, so caches and embeds can share them.
Every page but the homepage has both the app menu and a "Sign in" link in its
header, and the script of `@wompland/pages` shows the one that fits, from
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
