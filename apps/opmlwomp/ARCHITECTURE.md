# OpmlWomp architecture

OpmlWomp manages OPML subscription lists. A person signs in, makes lists, and adds
feeds to them by pasting any address. Each list is published as OPML at
`/l/<username>/<slug>.opml`, where a feed reader such as RiverWomp can follow it.

## Finding feeds

`src/discover` turns an address into what is behind it. It knows nothing of HTTP
routes or the database, and loads pages through one function it is given.

1. A YouTube address has its own rule, below.
2. An address that is an OPML list or a feed (RSS, Atom or JSON Feed) is the answer.
3. Otherwise, the answer is every feed the page names in `<link rel="alternate">`.
4. When it names none, the front page of the same host is tried the same way.

Every feed found is read before it is offered, so broken links and JSON that is not
a feed are left out, and each has its real title. A list keeps the address the site
gives out, not the one it redirects to today.

One feed is added at once. Several open a dialog where the person ticks the ones
they want. The server renders the dialog, and `src/client/list-page.ts` only makes it
modal, so the page works without its script.

### YouTube

| Address                                 | Feeds                               |
| --------------------------------------- | ----------------------------------- |
| `/channel/<id>`                         | The channel's, built from the id    |
| `/@handle`, `/c/<name>`, `/user/<name>` | The channel's, which its page names |
| `/playlist?list=`                       | The playlist's                      |
| A video, Short, live stream or embed    | The channel's that made it          |
| A video inside a playlist               | Both, to choose from                |

A video's page does not link to a feed. YouTube's oEmbed service names the channel,
and when a video may not be embedded, the `externalChannelId` in its page does. Other
channel ids on a YouTube page can belong to channels it recommends. Mixes, whose ids
start with `RD`, are made up for each viewer and are left out.

## Folders

A list has one level of folders, like FreshRSS's categories, and a feed is in one
folder or none. `src/opml` reads and writes folders as FreshRSS does. `@wompland/domain`
keeps the plain list that other womps use, and `src/opml/opml-list.ts` adds folders and
included lists to it.

An OPML file can say more than a list holds, so `readOpml` settles it:

- A feed in nested folders goes to the innermost one.
- Folders with the same title become one.
- A feed that comes twice stays where it came first.
- A folder with no feeds is left out.

An import adds what the list lacks and leaves what the person arranged. A feed that is
already in the list keeps its title and folder. One in no folder moves into the file's,
so importing a file again gives folders to a list that was imported without them.

## Included lists

A list can include other OPML lists by address, up to the 50 that RiverWomp reads.
They sit beside the folders, never in one. The list is published with an OPML 2.0
`<outline type="include">` row for each, and readers fetch its feeds from there.
OpmlWomp reads an included list once, for its title, when a person adds it by hand, and
never copies its feeds. A list cannot include itself.

These become included lists when `readOpml` finds them, at any depth:

- A `type="include"` row.
- A `type="link"` row whose address ends in `.opml`, which OPML 2.0 says to expand in
  place. Any other link is left out.
- A folder that FreshRSS fills from a list elsewhere, which it names in `frss:opmlUrl`.
  The feeds in that folder are left out, since they are FreshRSS's copy of that list.

OpmlWomp writes an include row, not `frss:opmlUrl`, because the row is part of OPML 2.0
and any reader may follow it, while the attribute is FreshRSS's own and comes with a copy
of the feeds that goes stale. The cost is that FreshRSS ignores include rows, so a list
that it reads from OpmlWomp lacks the feeds of the included lists.

## Who owns what

Lists belong to the AuthWomp account id, never to the username. OpmlWomp remembers
the usernames each account has held, so a list's address moves with a rename and
the old one redirects. Someone else's list answers 404, so its id reveals nothing.
Published lists are open to anyone who has the address.

Someone already signed in to AuthWomp is signed in when they open OpmlWomp, through
the client's silent sign-in. Anyone else sees the homepage, and is
signed in there once they sign in to AuthWomp. Signing out of AuthWomp or of
any womp signs them out here too.

## Sharing lists with other womps

`GET /shared/opml-lists` gives a person's lists to another womp they are signed in
to, as TubeWomp's does. RiverWomp asks it to offer the lists as rivers. The asking
womp sends a token that AuthWomp made for OpmlWomp, with the scope
`opmlwomp.titles.read`. OpmlWomp checks it against AuthWomp's published keys.

## Changing lists from other womps

`/api/lists` lets a womp such as ReaderWomp read and change a person's lists for them.
[docs/API.md](docs/API.md) describes it. `src/http/list-api.ts` holds its routes, and
`src/http/manage.ts` those of the pages. Both change lists only through `src/list-editor.ts`,
so they share its rules, and readers of a list are told of each change either way. The limits
are in `src/db/lists.ts`.

Reading needs `opmlwomp.lists.read` and writing `opmlwomp.lists.write`. No scope lets a womp
delete a list or change its title or address. An admin of AuthWomp approves the womp that asks.
Until then, and with an AuthWomp from before these scopes, no womp gets a token for them, and
the rest of OpmlWomp works as it did.

## Broken feeds

The owner's page of a list says which of its feeds and included lists need attention. It
asks RiverWomp, which reads feeds all day, through `POST /api/problems` at
`RIVERWOMP_URL`. RiverWomp answers for every address it knows, whether or not anyone
follows this list there, and it decides when a failure has lasted long enough to report.
OpmlWomp stores none of it.

- An included list is marked only when its own file cannot be read. Problems with its
  feeds show on the page of the list that holds them.
- A feed that moved gets an "Update address" button, which changes its address and keeps
  its title and folder. Nothing changes by itself.
- The answer is checked in `src/problems.ts`. `src/ui/problem-text.ts` puts RiverWomp's
  errors in plain words.
- The page waits up to 2 seconds. After a failure or a bad answer it says nothing of
  broken feeds, and the failure is logged. Without `RIVERWOMP_URL` it never asks.

A list's addresses go to RiverWomp each time its owner opens the page. The published list
says nothing of what is broken.

## Telling readers of changes

Each list names the rssCloud server at rpc.rsscloud.io in its `source:cloud`, so a
reader such as RiverWomp can ask it for news of the list. Every change to a list
or to what is in it, also one through the API, pings that server through `@wompland/rsscloud`, which fetches the
list and tells its readers. The page does not wait for the ping, and a failed one is logged
and not retried, since readers still poll. A server that the internet cannot reach,
as in development, names no cloud and sends no pings.

Each list is also served with a `Link` header that names the same server as its
WebSub hub. The one ping reaches both kinds of reader.

The rssCloud server has a public log, so the address of a list that changes is no
longer known only to the people its owner gave it to.

Readers that follow a list at an old username are not told of changes, because pings
name the current address. They still find them when they poll.

## Safety

- People choose the addresses the server fetches, so `@wompland/outbound` refuses
  private networks. Each page is limited to 8 MB and each search to 20 seconds and
  20 links.
- Only http(s) addresses get into a list, whether from a page, a form or an imported
  file.
- Forms accept posts only from OpmlWomp's own origin, and pages have a strict
  Content Security Policy.

## Storage

One SQLite file, through `node:sqlite`. `src/db/schema.ts` holds the migrations.
