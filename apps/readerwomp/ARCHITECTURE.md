# ReaderWomp architecture

ReaderWomp is a feed reader built on two other womps. OpmlWomp keeps the list of feeds a person
follows, and RiverWomp gathers their posts. Today a person can sign in, connect ReaderWomp and
choose a list. #133 to #136 add the posts, the web reader, the API for apps such as
NetNewsWire, and editing.

## Signing in and connecting

`@wompland/oidc-client` does both, and `src/http/sign-in.ts` says what ReaderWomp is. A sign-in
says who someone is and asks for nothing else. A **connection** lets ReaderWomp act for them at
OpmlWomp and RiverWomp, also while they are away. The person agrees to it on AuthWomp's page.
See [How womps authorize calls to each other](../../docs/authorization.md).

- `src/permissions.ts` lists what a connection asks for, in words. When an admin of AuthWomp
  has not approved something, the pages name it and say who can.
- A connection has only what was approved when the person agreed. They connect again to add
  what was approved later.
- The refresh token of each connection is in the database. It is of no use without
  ReaderWomp's own key, which is in a file beside it.
- Nothing asks AuthWomp whether a connection still works. ReaderWomp finds out when it uses
  it, and the person can connect again. A connection that is refused is kept, because AuthWomp
  can let it work again, such as when the person gets back their access to ReaderWomp.

## Setup

Setup is a list of steps in `src/setup.ts`. Each step adds one fact, and is done when its fact
is there:

| Step          | Fact                                                | Table          |
| ------------- | --------------------------------------------------- | -------------- |
| `connect`     | A connection that can read and change lists         | `connections`  |
| `choose-list` | The id of the OpmlWomp list, picked or just created | `linked_lists` |

The next step is the first one whose fact is missing. No table says how far a person is, so
nothing can disagree with the facts. A step that failed is run again from its start:

- Connecting again replaces the connection.
- Creating a list whose name the person has already gives that list, so a try that failed
  after OpmlWomp made the list does not leave two.
- Linking a list does nothing while one is linked, so a form that is sent twice, or from two
  tabs, cannot swap the list.

A new step goes in that list with its own fact. Sharing a private list with RiverWomp and
having RiverWomp follow it will be the next two.

Unlinking forgets the list here and keeps the connection. ReaderWomp never deletes a list, and
OpmlWomp's API has no way to.

## Lists

`src/opml-lists.ts` is the only code that calls OpmlWomp. It checks every answer and turns each
failure into one of a few problems, which `src/ui/notices.ts` puts in words. Pages read the
list's title and number of feeds from OpmlWomp each time, and ReaderWomp stores neither. While
OpmlWomp is away, the pages say so and settings goes on working.

A list that ReaderWomp creates is public, as every list in OpmlWomp is until it has private
ones (#128). The form says so.

## Without the other womps

ReaderWomp is nothing without OpmlWomp and RiverWomp, so it does not start without their
addresses, and says which one is missing. Tokens go only to those two origins.

## Safety

- Forms accept posts only from ReaderWomp's own origin.
- Pages have a strict Content Security Policy. Trusted Types are required, with no policy
  allowed, so no script can write markup.
- A person's data is keyed by their AuthWomp account id, which never changes.

## Storage

One SQLite file, through `node:sqlite`. `src/db/schema.ts` holds the migrations.
