# How a womp registers with AuthWomp

This is the design for #154. #155 to #162 build it. Until those are done,
it describes what will be true, not what is.

Today an admin types everything AuthWomp knows about an app into `/admin`: its name,
redirect URI, home page, logo, API, address and scopes. All of that is already in the
womp's code and settings. Copying it by hand is slow, a mistake shows up only when a
call fails, and it has to be done again each time the womp changes.

A womp should say these things itself. An admin should only decide whether to allow
them.

## Words

- An app's **document** is what the app says about itself, at an address on its own site.
- The **approved settings** are what an admin agreed to. AuthWomp works with these.
- A **change** is a difference between the two.

## Rules

1. **A document is a request.** It gives an app nothing. AuthWomp signs people in and
   issues tokens by the approved settings only.
2. **AuthWomp fetches the document.** No womp sends one in, so there is no address where
   strangers can register an app.
3. **Everything in a document is on the app's own origin.**
4. **An admin approves exactly what the page showed.**
5. **A document that is missing, broken or out of reach changes nothing.**
6. **Time and lack of use never take a permission away.** An app that nobody touches for a
   year keeps everything, and `/admin` does not ask about it. Only a person takes a
   permission away.
7. **Who may use an app is the admin's choice.** A document says nothing about it.
8. **Every womp works alone.** Another womp adds something, and is never needed to start.
9. **A womp needs a sign-in server, not AuthWomp.** What only AuthWomp can do is extra.

## The document

`@wompland/oidc-client` serves it at `/auth/client.json`, next to the other addresses of
the sign-in. It is made from the options of the womp's `OidcClient`, which declare its API
and every scope it asks for.

**Code can use only what is declared.** Calling another womp with a scope that is not in
the options throws, and so does protecting a route with a scope that is not of the womp's
own API. The document and the code can then not say different things.

```json
{
  "client_id": "qmFiPvWPh7L9sMksbH2egQ",
  "client_name": "RiverWomp",
  "client_uri": "https://river.wompland.com/",
  "logo_uri": "https://river.wompland.com/favicon.svg",
  "redirect_uris": ["https://river.wompland.com/auth/callback"],
  "scope": "openid profile email opmlwomp.titles.read tubewomp.titles.read"
}
```

| Field           | Says                                                                | In `/admin` today                  |
| --------------- | ------------------------------------------------------------------- | ---------------------------------- |
| `client_id`     | Which app this is                                                   | made by AuthWomp                   |
| `client_name`   | Its name                                                            | Name                               |
| `client_uri`    | Its home page, for the app menu                                     | App URL                            |
| `logo_uri`      | Its logo, for the app menu                                          | Logo URL                           |
| `redirect_uris` | Where a sign-in may go back to                                      | Redirect URIs                      |
| `scope`         | What it asks for, of both kinds. `offline_access` is in here too    | May ask for, May keep a connection |
| `wompland_api`  | The API it offers, such as `opmlwomp`. Left out when it offers none | API                                |
| `jwks`          | The public halves of its keys, once it has any                      | Nothing                            |

The API's address is not in the document. It is the origin the document came from, which
is also the womp's `APP_URL`.

The names are those of OAuth client metadata
([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)). `wompland_api` is our own.
The document is public. It holds no secret, and nothing in it is secret.

### Checks

AuthWomp fetches the document over https, with a time limit of 5 seconds and a size limit
of 16 KB. Only an app on localhost can use http. AuthWomp does not follow redirects, and
refuses private addresses, with `@wompland/outbound`. `AUTHWOMP_ALLOW_PRIVATE_NETWORKS=1` allows private addresses, for
someone who runs their womps on a home network or a VPN such as Tailscale. It is on by
itself when AuthWomp's own issuer is on localhost.

It then refuses a document as a whole when:

- `client_id` is not this app's.
- An address in it is on another origin than the document.
- A required field is missing or has the wrong type. All but `logo_uri` and
  `wompland_api` are required.
- Another app has the same name or the same API.
- It shows the private half of a key.

Fields that AuthWomp does not know are ignored, as RFC 7591 says.

## Adding an app

1. Deploy the womp. It needs only its own address and AuthWomp's.
2. In `/admin`, choose **Add an app**. Type its name and its address, such as
   `https://river.wompland.com`, and choose who may use it.
3. AuthWomp reads the womp's document and shows what it asks for:

   > **RiverWomp asks for this**
   >
   > - People sign in and go back to `https://river.wompland.com/auth/callback`
   > - In OpmlWomp: see the names and addresses of your lists
   > - In TubeWomp: see the names and addresses of the OPML lists you publish
   > - Prove itself with its own key `cn-I_WNMClehiVp51i_0VpOENW1upEerA8sEam5hn-s`
   >
   > **[Approve]**

Before that the app has no redirect URI and no key, so nobody can sign in to it.

**An app that has no key of its own, or is not running yet,** gets a client id and secret,
which AuthWomp shows once. Put both in its settings, start it, and open it in `/admin` to
approve what it asks for.

**An app that exists** is given its address on its page in `/admin`. It keeps its client
id, secret, groups, sign-ins and connections. When its document asks for what is approved
already, there is nothing to do.

**An app with no address** keeps the form there is now. The homepage is one: it is a
static page that signs in without a secret.

## When a womp changes

A womp publishes its new document by being deployed. Nothing has to be told to AuthWomp.

AuthWomp reads each document once a day, and whenever an admin opens `/admin` or the app there.
After a deploy, an admin therefore sees the change at once. The top of `/admin` names the apps
that wait for approval, and the log has a line for each.

### What waits for an admin

| Change                                                                       | What happens                                                                                                                                                                             |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logo or home page                                                            | A changed one applies by itself, when the approved one is on the app's own origin too. The first one waits, because it puts the app in the menu, and so do the ones of an app that moves |
| Name                                                                         | Waits. People see it on the **Connect** page and trust it                                                                                                                                |
| A new redirect URI                                                           | Waits. Codes are sent there                                                                                                                                                              |
| API                                                                          | Waits. Tokens are made for it                                                                                                                                                            |
| A new scope, or `offline_access`                                             | Waits                                                                                                                                                                                    |
| A scope, `offline_access`, redirect URI, API or key that is no longer listed | Stays approved, and goes on working. `/admin` asks whether to take it away                                                                                                               |
| A new key                                                                    | Waits. Whoever has it can act as the app                                                                                                                                                 |
| The app moves to another address                                             | Never from a document. An admin changes the address, then approves                                                                                                                       |

**What an app stops asking for stays approved**, because the usual reason is a womp that
went back to an older version. When it goes forward again, nothing needs approving and
nobody notices. The same holds for a redirect URI: without the old one, going back would
stop everyone from signing in.

It is also still usable. The app can get a token with that scope at any time, so an admin
should take it away when it is gone for good. Until then it counts as something to review,
and the app's page has a **Take away** button for it. That button also does nothing when the
app has asked for it again since the page was shown. AuthWomp never takes it away by
itself, because it cannot tell a rollback from a removal.

"No longer listed" is about the document, never about use. AuthWomp does not look at when
a scope was last used.

AuthWomp logs each difference between a document and the one before it. A scope that an
app stops asking for and later asks for again is therefore in the log, although nobody had
to approve it.

**A changed redirect URI, name or API must work before and after.** The womp and the
approval never change at the same moment. A womp that moves its callback lists both
addresses for one release.

### Approving

The page shows each change next to what is approved now, and one **Approve** button for
all of them. The form carries the list of changes that the page showed. AuthWomp works the
changes out again when it is sent, from the document it read last, and shows the page again
when they differ.

Comparing only the document would not be enough. The changes also depend on what is
approved, on which APIs are here, and on which scopes this AuthWomp knows. Any of these
can change while the page is open. The **Connect** page already compares what it showed in
this way.

### An approval works at once

A womp that needs a new scope has to be running before an admin can approve it, because
only then does its document ask. People will already have signed in to it. They must not
have to do so again.

So AuthWomp keeps every scope for a person that a sign-in asked for and that it knows,
approved or not. It already checks what the app may have each time it issues a token.
That check then decides, in both directions: a new approval counts from the next token,
and so does taking one away.

This passes nothing by the person, who is not asked about scopes at a sign-in. The same goes
for the connections of an app that is **Part of WompLand**: they have what is approved now. The
connection of any other app has only what its page listed, and a new scope there means connecting
again.

**Part of WompLand** is the one setting besides who may use the app that no document asks for.
An admin ticks it on the app's page. See
[One app with different parts](authorization.md#one-app-with-different-parts).

Until the approval, the womp gets `invalid_scope` and says that it cannot reach the other
womp, as RiverWomp's form does now.

### The order for a new scope

1. **AuthWomp**, so that it knows the scope and its plain words.
2. **The womp that offers it**, then **the womp that asks for it**.
3. **Approve the womp that offers it**, when it had no API before. Until then `/admin`
   says that womp is not set up, and does not offer its scopes. RiverWomp is in this
   position when ReaderWomp comes.
4. **Approve the womp that asks for it.**

An AuthWomp that does not know a scope yet says so on the page, and the rest can be
approved. Once it knows the scope, the page offers it.

### Versions that do not match

- **A newer document, an older AuthWomp:** fields it does not know are ignored, and scopes
  it does not know are shown as such.
- **An older document, a newer AuthWomp:** a new field is always optional. When it is
  missing, that means what it meant before the field existed.
- The document has no version number. A field never changes its meaning. A new meaning
  gets a new name.

### When a document cannot be read

The approved settings go on working, for as long as it takes. `/admin` says since when
the document could not be read, and why. A womp that is down for a week is not signed
out, and loses nothing.

## When not every womp is there

Everything is open source. Someone may run AuthWomp with only RiverWomp, or with womps of
their own. WompLand itself starts without ReaderWomp.

- **A womp knows another one only from its own settings**, such as `OPMLWOMP_URL`. Without
  the setting it does not offer what needs that womp, and does not ask for its scopes.
  Its document then does not mention it either. OpmlWomp, TubeWomp and RiverWomp work
  this way today.
- **AuthWomp's code knows the names of all scopes. That says nothing about what is
  installed.** `/admin` offers only AuthWomp's own scope and those of APIs that an approved app has.
- **A document may ask for a womp that is not there**, because someone set its address
  before adding it. The page says "OpmlWomp is not set up here", and the rest can be
  approved. It does not count as something to review until OpmlWomp is added. The
  **Connect** page leaves it out.
- **A womp that is added later** needs its address in the settings of the others. Their
  documents then ask for its scopes, and an admin approves.
- **A womp that is removed** leaves scopes that lead nowhere. AuthWomp refuses a token for
  it, and the womp that asked says it cannot reach it. Clearing the setting ends that.

ReaderWomp is the exception to rule 8. It is built on OpmlWomp and RiverWomp, so without
their addresses it does not start, and says which one is missing.

## With another sign-in server

A womp can use a server that is not AuthWomp, such as one a person already runs for their
other apps. What the server must support is in the
[README of `@wompland/oidc-client`](../packages/oidc-client/README.md#with-another-sign-in-server).

| With any OpenID Connect server       | Only with AuthWomp                   |
| ------------------------------------ | ------------------------------------ |
| Signing in and out                   | Reading a document and approving it  |
| Everything a womp does by itself     | Calls between womps, and connections |
| Checking that a sign-in still counts | The menu of apps                     |

- **Registering is done on that server**, in its own way. The womp needs a client id and a
  secret, as today. Secrets therefore stay possible after #160.
- **A womp never needs its document to be read.** It cannot tell whether that happened, and
  nothing in it depends on that.
- **The server's discovery document says what it can do.** A womp asks only for womp scopes
  listed in `scopes_supported`, since some servers refuse a sign-in that asks for others.
  When there are none, the womp makes no calls to other womps, and its pages do not
  mention them. There is no setting for this. ReaderWomp is nothing without other womps, so
  its pages then say only that it cannot work there.
- **That server decides who gets in.** A womp lets in everyone the server signs in. With a
  public one, that is everybody with an account there. The guide for each womp must say
  so.
- **Data belongs to the account id of one server.** Changing to another server gives each
  person a new id, so they start with nothing. Moving data between accounts is not part
  of this.
- **A server without usernames works.** Public addresses then hold the account id.

Another server could in principle issue tokens for calls between womps. It would need our
scopes, `resource` and RFC 9068 tokens. We do not promise that, and do not test it.

## What AuthWomp stores

The approved settings stay in the columns and tables they are in now. An AuthWomp from
before this can therefore run on the same database, with all of them.

One table holds the approved keys of each app. An app with keys has an empty secret hash,
which no secret matches. An AuthWomp from before keys therefore refuses the app until an
admin gives it a new secret, and never takes it for a public app.

Another table holds, for each app with an address: the address, the last good document,
when it was read, and since when and why reading it has failed. The changes are worked out
from that and the approved settings each time, so they cannot get out of step.

## Signing in with a key

Each womp makes a key pair at its first start, keeps the private half on its own
disk, and publishes the public half in its document as `jwks`. It proves itself to
AuthWomp with a signed statement in place of a secret (`private_key_jwt`,
[RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)). AuthWomp then holds nothing that can
be used to act as the app. Keys are for ES256, and `/admin` names one by its thumbprint
([RFC 7638](https://www.rfc-editor.org/rfc/rfc7638)).

- **A new womp then needs no id or secret from AuthWomp.** Its client id is the
  address of its document, which it knows itself. The apps that exist keep the ids they
  have, because tokens, connections and shared lists name them.
- **A new key waits for an admin**, like a redirect URI. Whoever could change a document
  could otherwise become the app. A womp publishes its next key beside the one it uses,
  and changes over when the old one is thrown away. An operator does both, with a command. A
  womp never does it by itself, because then an admin would be asked by time alone.
- **Approving a key ends the secret.** AuthWomp deletes the secret's hash, so a leaked one
  is worth nothing afterwards. While the document cannot be read, `/admin` does not offer a
  key that would do so, because the app may be back at a version without keys. Going back to a version without keys, of the womp or of
  AuthWomp, means giving the app a new secret, which ends the key. An AuthWomp from before
  documents cannot open an app whose client id is an address, so don't go back that far once
  there is one.
- **The womp finds out by itself which one counts.** It uses its secret until AuthWomp no
  longer knows it, and then its key. While AuthWomp takes neither, nobody new can sign in,
  and people who are signed in stay so for up to an hour.
- **A secret stays possible**, for other sign-in servers and for anyone who prefers one.
  An app has one or the other, never both.
- **The womp makes its `SESSION_SECRET` too**, and keeps it beside its key, unless one is
  set. A new womp then needs only its own address and AuthWomp's. When that file may have
  leaked, the operator deletes it: the womp makes both again, and an admin approves the new
  key and takes the old one away.

This is what the
[Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)
draft describes. It is not finished. We use its format and its rules for fetching, and do
not claim to support it: AuthWomp reads only the documents of apps that an admin added.

## Threats

| Threat                                                           | Answer                                                                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stranger registers an app                                      | Only an admin can add one. AuthWomp fetches, and takes nothing in                                                                                        |
| A womp is taken over and asks for more                           | It waits for an admin, who sees what is new. What was approved before and not taken away can be used at once, which is why `/admin` asks to take it away |
| A womp that is taken over sends sign-in codes somewhere else     | Redirect URIs are on its own origin, and a new one waits                                                                                                 |
| An app takes another's name to win trust on the **Connect** page | A name waits, and no two apps have the same one                                                                                                          |
| An app claims another womp's API, to be sent its tokens          | An API waits, and belongs to one app. Womps send tokens only to addresses in their own settings                                                          |
| An address makes AuthWomp fetch something inside its network     | Only an admin types addresses. Private ones are refused unless a setting allows them, redirects are not followed, and size is limited                    |
| A womp's key leaks                                               | Someone can act as the womp until an admin gives it a new secret, which ends the key at once                                                             |
| A signed statement is seen on its way, and sent again            | It is over after a minute, is only for this AuthWomp, and is sent over https                                                                             |
| Something changes between reading the page and approving         | The list of changes differs, and the page is shown again                                                                                                 |
| An admin gets used to approving without reading                  | A changed logo or home page does not ask, so a page that asks is rare and is about access or trust                                                       |

One risk stays. An admin who approves a womp that was taken over gives it what it asks
for. The page can make that visible, and cannot prevent it.

## What was not chosen

- **Womps registering themselves**
  ([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591), section 3). It needs an address that
  anyone can send to, and a way for a womp to prove that it owns its site. Fetching from
  the site already proves that.
- **A list of all womps in AuthWomp's code.** Every change to a womp would need a release
  of AuthWomp, and addresses differ between web01 and a developer's machine.
- **Applying new scopes without asking.** Whoever can deploy one womp could then read
  people's data in all of them.
- **A second document for the API**
  ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)). It is meant for apps that find an
  API at run time. Our womps have the addresses in their settings, and one field is enough.

## The order of the work

| Issue | What                                                                       | What changes for an admin                    |
| ----- | -------------------------------------------------------------------------- | -------------------------------------------- |
| #155  | An approval takes effect without signing in again                          | Ticking a scope works at once                |
| #156  | `@wompland/oidc-client` publishes the document                             | Nothing                                      |
| #157  | Adding an app by its address, and approving                                | New apps need a name, an address and a click |
| #158  | Reading documents again, and showing changes                               | `/admin` says what to review                 |
| #159  | OpmlWomp, TubeWomp and RiverWomp register by address                       | No more fields to copy for them              |
| #160  | Keys in place of secrets                                                   | Nothing to copy for a new womp               |
| #162  | Tests of each womp without the others                                      | Nothing                                      |
| #161  | Low priority: `@wompland/oidc-client` works with any OpenID Connect server | Nothing                                      |

#155, #156, #161 and #162 do not depend on anything, and nothing waits for #161. Each step
works with the ones before and after it, and every app that is not moved goes on as it is.
