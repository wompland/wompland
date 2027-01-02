# ReaderWomp architecture

ReaderWomp is a feed reader built on two other womps. OpmlWomp keeps the list of feeds a person
follows, and RiverWomp gathers their posts. ReaderWomp keeps a copy of each person's posts, with
what they read and starred. A person signs in and chooses a list. ReaderWomp has
RiverWomp follow that list, syncs its posts, and shows them on the web and in apps such as
NetNewsWire. The person changes the list in OpmlWomp or in such an app.

## Signing in and connecting

`@wompland/oidc-client` does both, and `src/http/sign-in.ts` says what ReaderWomp is. A sign-in
says who someone is and asks for nothing else. A **connection** lets ReaderWomp act for them at
OpmlWomp and RiverWomp, also while they are away. ReaderWomp gets it by itself, and the person
sees nothing of it, because WompLand is one app with different parts. See [How womps authorize calls to each other](../../docs/authorization.md).

Someone already signed in to AuthWomp is signed in when they open ReaderWomp. A page load without a
session asks AuthWomp each time, and anyone it does not know sees the homepage.

A page that finds no connection, one that lacks a scope, or one that has ended, sends the browser to
AuthWomp and back with `connectSilently`. That is tried once a minute at most. When it does not help,
the page says what is wrong and offers a link to try again. An AuthWomp where ReaderWomp is not
**Part of WompLand** wants to ask the person first, so the link then says **Connect** and leads to
its page.

- `src/permissions.ts` lists what a connection asks for, in words. When an admin of AuthWomp
  has not approved something, the pages name it and say who can.
- The database has the scopes that a connection got. AuthWomp may allow more by now, so setup and
  settings get a new connection when some are missing.
- The refresh token of each connection is in the database. It is of no use without
  ReaderWomp's own key, which is in a file beside it.
- Nothing asks AuthWomp whether a connection still works. ReaderWomp finds out when it uses
  it, and gets a new one when the person opens a page. A connection that is refused is kept, because AuthWomp
  can let it work again, such as when the person gets back their access to ReaderWomp.

## Setup

Setup is a list of steps in `src/setup.ts`. Each step adds one fact, and is done when its fact
is there:

| Step          | Fact                                                          | Where                  |
| ------------- | ------------------------------------------------------------- | ---------------------- |
| `connect`     | A connection that can read and change lists                   | `connections`          |
| `choose-list` | The id of the OpmlWomp list, picked or just created           | `linked_lists`         |
| `follow-list` | The id of the river that reads it, and whether that is “ours” | `linked_lists.river_*` |

The next step is the first one whose fact is missing. No table says how far a person is, so
nothing can disagree with the facts. A step that failed is run again from its start:

- `connect` runs by itself. A new connection replaces the one before.
- Creating a list whose name the person has already gives that list, so a try that failed
  after OpmlWomp made the list does not leave two.
- Linking a list does nothing while one is linked, so a form that is sent twice, or from two
  tabs, cannot swap the list.
- Following a list asks OpmlWomp and RiverWomp what is there, and does what is missing.

A new step goes in that list with its own fact.

### Following the list

`src/following.ts` runs the last step as soon as a list is chosen. It reads the list from OpmlWomp, shares
it with RiverWomp when it is private and not shared yet, and has RiverWomp follow it. RiverWomp gives
the river that the person has for that address, or makes a private one. Nothing is synced before
the river is stored.

- **Whose river it is.** A river is ours when RiverWomp says that ReaderWomp may remove it
  (`removable`). That is right also when the answer to the first try was lost and a second try finds
  the river there. A river that the person made in RiverWomp is never ours.
- **When RiverWomp cannot read the list**, the river is stored all the same, and the page shows the
  reason in RiverWomp's words. RiverWomp tries again by itself.
- **A list that has a new address** gets a new river, because RiverWomp knows a list by its address.
  The one before it is removed if it is ours.
- **Two tabs.** One person's following and unlinking run one after the other, in this process.

The same button repairs a list later. When a public list is made private, RiverWomp may not read it
any more. The reader says so and offers **Let RiverWomp read it**. When the river was removed in
RiverWomp, it offers **Make it again**.

### Unlinking

Unlinking removes the river if it is ours, forgets the list here and keeps the connection. ReaderWomp
never deletes a list, and OpmlWomp's API has no way to.

- **While RiverWomp is away**, the list is unlinked all the same, and the river stays. Settings says
  that, and that the person can remove it in RiverWomp. Nothing remembers the river here, but
  linking the same list finds it again as ours, and unlinking then removes it.
- **RiverWomp can still read a private list afterwards.** OpmlWomp's API cannot take a share back,
  and the person may use it for another river. Settings leads to the list's page in OpmlWomp, where
  they can stop it.

## Lists

`src/opml-lists.ts` is the only code that calls OpmlWomp. It checks every answer and turns each
failure into one of a few problems, which `src/ui/notices.ts` puts in words. Pages read the
list's title and number of feeds from OpmlWomp each time, and ReaderWomp stores neither. While
OpmlWomp is away, the pages say so and settings goes on working.

A list that ReaderWomp creates is private. Choosing a private list lets RiverWomp read it too, and the
page says so before that.

### Changing the list

`src/list-editing.ts` is the one way to change what is in the list. Apps such as NetNewsWire use it. It makes
the change in OpmlWomp and then reads the list again, so the change shows at once.

- **While OpmlWomp is away or refuses**, nothing changes here, and the person is told.
- **When the change was made but the list could not be read again**, the call fails with an error of its
  own, and the app gets a 503.
- **What an included list brings** cannot be changed here, because the next sync would bring it back.
  A folder of the person's own with the same name as an included one cannot be renamed or deleted here
  either, because a folder is known by its name.
- **A feed is in one folder of the list's own.** Adding one that is already in another folder leaves it
  there. Moving it takes it out of the other.
- **Deleting a folder** keeps its feeds, in no folder.
- **Adding a feed waits for its posts**, for 10 seconds at most. ReaderWomp has RiverWomp read the
  list and the new feed at once, and then syncs. NetNewsWire asks for the posts of a new feed once,
  right after it is added, and otherwise has none until its next refresh. After an import, or while
  RiverWomp is away, the posts come with a later sync. `pnpm --filter womps-tests feed-add-speed` in
  the root measures how long it takes.

The web pages do not change the list. They link to its page in OpmlWomp, which has everything for that.
A change made there shows here after the next sync, or at once with **Refresh**.

OpmlWomp links back. It asks `GET /shared/list-uses` which list a person reads here, with a token for
`readerwomp.list-uses.read`, and `src/http/list-uses.ts` answers.

## Posts

The web reader and the API for apps use the same core, so both always show the same thing. It is
`store.posts` (lists, ids, marking), `subscriptionsOf` (feeds and folders with their counts) and
`Syncs` (refresh). `src/posts.ts` has its types.

- **Posts belong to a person.** Two people with the same feed each have a copy. Sharing the text
  would save some disk for the few people on one server, and cost a count of who still needs it.
- **A post's id** is a whole number below 2^53. It never changes and is never used again, because
  an app that has a post never asks for it again.
- **A feed's number** is ReaderWomp's own, given when the feed is first seen in the list, also
  before RiverWomp knows the feed. It belongs to the feed's addresses. Rows in `feeds` are never
  deleted, so a feed that comes back has its old number.
- **Lists are in the order of publication**, and “up to a moment” is about arrival. Each page of
  posts says when the newest post arrived (`until`). “Mark all read” up to there leaves alone what
  came later, whatever its date. Arrivals always go up, also when the clock does not.
- Marking passes over ids that are not there, so an app can send old ones.

### What starts as unread

When a feed is new to a person, its posts of the last 3 days are unread, and older ones are read.
Someone who comes from another reader with a few hundred feeds has seen most of 30 days of posts.
All unread would be thousands of posts, and all read would look as if nothing works. The older
ones are under “All”. Everything that comes more than a day after a feed's first post is unread,
even if the feed dates it long ago. `UNREAD_BACKLOG_DAYS` in `src/db/synced-posts.ts` changes this.

### What is deleted

A post is deleted when all of this is true: it is read, it is not starred, it came more than 30
days ago, it was read more than 30 days ago, and RiverWomp no longer offers it. This runs only
at the end of a sync that reached the last page, when that last point is known.

`forgotten_posts` keeps the feed and guid of each deleted post for good. RiverWomp can meet an old
post again and offer it as new, and it must not come back as unread. That is about 1 MB a year
for 50 posts a day.

When a feed leaves the list, its posts leave every list but the starred one. Nothing is deleted
for 30 days, so a feed that comes back in that time has everything as it was. After that its
unread posts are deleted. Read posts follow the rule above, and starred ones stay.

Unlinking a list deletes no posts. Linking the same list again brings them back as they were.

## Syncing

`src/syncs.ts` syncs everyone who has a river every 5 minutes, one person after the other, also
while they are away. In the first 10 minutes after RiverWomp began to follow a list it is every 15
seconds, because RiverWomp is still reading the feeds and someone is waiting. Until the first posts
are there, the reader says that they are on their way, and shows them by itself. A refused connection is tried once an hour until there is a new one. When the reader or settings
opens with a new one, it syncs first, so that the page does not go on about the old one.
A second request for the same person waits for the sync that is running.

`src/person-sync.ts` does one sync:

1. Read the list from OpmlWomp, and then the river's feeds from RiverWomp. Join them.
2. Read pages of posts after the stored cursor, up to 100 pages.
3. At the last page, clean up.

Each page is stored in one transaction with the cursor after it. A crash loses at most the page
that was on its way, and storing a page twice changes nothing. A post is known by its feed and
guid, not by RiverWomp's id. When RiverWomp answers that the cursor is too old, reading starts
from the beginning, and posts that were not seen by the end are no longer offered.

A page can have posts of a feed that is not known yet. Then the feeds are read again. A feed that
is still missing has left the list, and its posts are skipped: RiverWomp delivers them again when
the feed is back. While RiverWomp cannot read the list, the page waits for the next sync instead.

### Joining the list and the river

`src/joined-feeds.ts` joins them by address:

| Question                                | Who says it                                           |
| --------------------------------------- | ----------------------------------------------------- |
| Which feeds and folders the person has  | OpmlWomp's list                                       |
| Which feeds the included lists bring    | RiverWomp, which reads those lists                    |
| Where a feed is now, and what is broken | RiverWomp                                             |
| The title of a feed                     | OpmlWomp, or RiverWomp for a feed of an included list |

- A feed that moved is found by its former addresses. When two feeds in the list turn out to be
  one, they become one here, and a post that both had is read or starred if either copy was.
- A feed that only RiverWomp has is stored out of sight. The list may have just lost it, or just
  got it, and RiverWomp delivers its posts only once.
- A list that names a feed's new address before RiverWomp has said that the feed moved seems to
  have a new feed. The two become one at the next answer of RiverWomp.
- Two folders with the same title, one from an included list, are one folder.

### While a womp is away

`syncs` keeps the last good answer of each womp. While one is away, the other one's news is joined
with that. An answer that fails, a list that is gone and a list that RiverWomp cannot read change
no feeds and no posts. A RiverWomp from before its posts API (#131) counts as one that cannot give
posts yet, and not as a lost river. `syncs` also says which womp fails, why and since when, and the pages show it.

### Comparing with the original feeds

`src/compare-feeds.ts` is a script for the operator that finds posts that got lost on the way. See
[deploy/README.md](deploy/README.md#checking-that-no-post-is-missing). It opens the database read-only.

- **It reads feeds with a small reader of its own**, `src/comparison/feed-items.ts`, and not with
  RiverWomp's parser. A post that RiverWomp's parser overlooks would be missing on both sides otherwise. The
  reader has to make the same guid from an item as RiverWomp: its id, else its address. A test in
  `tests/womps` compares the two with a real RiverWomp.
- **An item without an id and an address** is found by its date, because RiverWomp makes its guid from
  its cleaned text.
- **`src/comparison/compare.ts` says which differences are normal**, and why. A post that only ReaderWomp
  has is extra when the feed still has an older one that ReaderWomp has too.

## The web reader

A sidebar of folders and feeds stands beside one list of rows, and a post opens in its row. On a
phone the sidebar is a drawer. `src/http/reader-routes.ts` has the routes, `src/ui/` the pages and
`src/client/reader/` the script. The page is made from what the last sync stored and calls no other
womp, so it opens as usual while one is away, and says which.

### What an address says

The address of the page says which list it shows and which post is open: `view`, `order`, `feed` or
`folder`, `after` and `post`. `src/list-address.ts` reads and writes it. So a reload and a bookmark
show the same list.

- **Reload.** The open post is there again at the top of the window, also when it is read by now
  and the list has only unread posts. When it was far down, the list starts with it. Without an
  open post the list starts from its top, and posts that were read leave the unread list.
- **Back** closes the open post. However many posts someone opens after each other, that is one
  step back. Back from another site shows the page as it was where the browser keeps it.

### What marks a post as read

Opening a post marks it, and so does opening its original. Scrolling past it does not. A post that
was just read stays in the unread list until the list is loaded again.

The list never changes by itself, except that the first posts of a new list show as they come. While the page is in view, the script asks once a minute how many
posts arrived after it was loaded, and offers them in a button.

“Mark all read” goes up to `until`, when the newest post had arrived as the page was made. It can be
undone: every post it marks gets the same `read_at`, and the undo finds them by that. The starred list does not have the
button, because it would mark posts that this list does not show.

### Without the script

The server makes every page, and each action is a form. Without the script someone can read, mark,
star, mark all as read and undo it, go to the next posts and refresh. Not there are the shortcuts,
the offer of new posts, and marking a post as read when its original opens.

### When the network is slow

The page shows a mark at once. `src/client/reader/outbox.ts` keeps it in the browser's storage until
the server has it, also when the page is closed, and tries again with longer and longer waits. After
2 seconds the page says how many changes are not saved. Only the last state of a post is kept, so
sending it twice changes nothing.

### Icons

Pages show feed icons from `/icons/<feed>`, which gives an icon only to someone who has the feed.
`src/feed-icons.ts` gets them from RiverWomp and keeps them in memory for a day, up to 16 MB. It asks
for 4 at a time. An icon that takes more than a second, or that RiverWomp does not have, is a letter
in a colored square. The browser loads only the icons in view and keeps them too.

### Times and days

The list is divided by day, so the server needs the person's time zone. The script puts it in the
`readerwomp_zone` cookie and loads the page again before it is first shown. Without it, times are
in UTC.

### Long lists

A page has 50 posts, and the script adds 50 more before the end comes into view. The browser lays out
only the rows near the window (`content-visibility`), so thousands of rows still scroll well. The row
heights in `src/client/reader.css` have to be exact for that, or the list jumps.

### Keyboard and screen readers

`src/client/reader/shortcuts.ts` has the keys, which are those of FreshRSS and Google Reader. “?” lists
them. They do nothing while someone types, with Ctrl, Alt or Cmd, or behind a dialog, and can be
turned off, because someone who speaks to the computer can press them by accident. Each row's title
is a button that says whether the post is open. It keeps the focus when the post opens and closes.

## Apps such as NetNewsWire

`src/google-reader/` is the part of the Google Reader API that NetNewsWire uses for a FreshRSS
account, at `/api/greader.php`. #120 has what the app sends and which answers break it. It is a thin
layer over the core that the web reader uses. `test/net-news-wire.ts` makes the calls of the app in
the tests.

- **Ids.** A post is its number here, and a feed is `feed/` and its number. Both are looked up
  together with the person, so an id of someone else is like one that does not exist.
- **Failing is better than an empty answer.** An app drops its feeds when an answer has none. Until
  the first list is here, every call answers 503.
- **The plain Google Reader paths are not there.** An app needs the address that settings show.
- The edit token is the same for everyone and not checked. It protects cookies, and this API takes
  only the `Authorization` header. A session of the web reader does not open it.

### App passwords

A person makes one for each app, in settings. `src/app-passwords.ts` has the format.

- A password is 140 random bits and is shown once. The database has only a SHA-256 hash. That is
  enough because nobody can guess 140 bits, however fast each guess is.
- The token that an app gets is made from its password, and only its hash is stored too. Revoking a
  password deletes both hashes, so the token ends at once.
- The password alone says who someone is. The username that an app sends is not looked at, because
  it can change in AuthWomp.
- “Last used” is right to the hour, so that not every call writes.
- After 10 different wrong passwords in 10 minutes, an address waits for the rest of that time. The
  same wrong one counts once, because an app with a revoked password sends it for ever. Nothing
  counts by person, and a signed-in app is never limited, so a stranger cannot lock anyone out.

### When someone loses access

AuthWomp says who may use ReaderWomp, and the connection says it here. AuthWomp gives no token
for a connection when the person lost access to ReaderWomp, was blocked or deleted, or clicked
**Disconnect**. The next sync finds that out and notes it in `syncs.refused_at`. From then on the
person's apps get 401, and signing in again gets 403.

- **How long it takes.** A sync runs every 5 minutes and a token lives that long, so usually about
  5 minutes and at most about 10. It takes longer only while AuthWomp is away.
- **While AuthWomp is away**, its last answer counts, however long that is. Working apps go on, and
  refused ones stay refused.
- **When access is back**, signing in from an app asks AuthWomp at once. After a block or a
  disconnect the person has to open ReaderWomp in a browser first, which gets a new connection.
- Losing access to only OpmlWomp or RiverWomp does not stop the apps. They show what is here.

### Changing the list from an app

Apps go through [the same code as the web](#changing-the-list). A refused change is a 409, and 503 says
that OpmlWomp is away. NetNewsWire shows most of these failures nowhere, and shows the old state after
its next refresh.

- When someone deletes a folder in NetNewsWire, the app unsubscribes the feeds in it.
- An import looks for 8 feeds at a time and leaves out those that OpmlWomp cannot find. After 50
  seconds it answers and goes on, because NetNewsWire waits for 60. A restart ends it, and the
  same file can be imported again.

## Without the other womps

ReaderWomp is nothing without OpmlWomp and RiverWomp, so it does not start without their
addresses, and says which one is missing. Tokens go only to those two origins.

## Safety

- Forms accept posts only from ReaderWomp's own origin.
- Pages have a strict Content Security Policy: no inline script or style, no frames, and forms only
  to ReaderWomp and AuthWomp. Trusted Types are required. The reader has one policy, `reader`, for
  markup from ReaderWomp's own server. Other pages allow none, so no script there can write markup.
- RiverWomp cleans posts, and `src/post-content.ts` cleans them again with a list of its own. Scripts,
  frames, forms and styles are taken out. Pictures, video and audio from the web stay.
- Links in posts open in a new tab without `opener`, and no other site learns the address of a page
  here. Sites that a post loads pictures from do see that someone loads them.
- An icon is a stranger's file. It is sent with a policy that lets it do nothing but be a picture.
- Posts for apps are cleaned in the same way, because apps show them as web pages.
- App passwords and tokens are in no log and no trace. An app sends them only in a body or a header.
- A person's data is keyed by their AuthWomp account id, which never changes.

## Storage

One SQLite file, through `node:sqlite`. `src/db/schema.ts` holds the migrations. The text of a
post is in a table of its own, because SQLite writes a whole row again to mark it read. With
100,000 posts of 3 KB for a person, the file grows by about 450 MB, and each list, count and page
of ids takes a few milliseconds on a laptop.
