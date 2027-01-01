# How womps authorize calls to each other

This is the design for #121. AuthWomp builds it in #122, #123 and #124, the
shared client in #125, and #126 to #131 use it. Until those are done, it
describes what will be true, not what is.

A womp calls another one in one of two situations:

| Situation           | Example                                                | Token names            | It comes from                    |
| ------------------- | ------------------------------------------------------ | ---------------------- | -------------------------------- |
| Acting for a person | ReaderWomp adds a feed to Ada's list in OpmlWomp       | the person and the app | a grant that Ada's sign-in made  |
| Acting as itself    | RiverWomp checks a private list that is shared with it | the app alone          | the app's own client credentials |

## One app with different parts

WompLand is one app with different parts. Its womps do not ask people for permission to work
together, and do not announce that they do. A person who opens ReaderWomp expects it to know their
lists, as they expect a mail app to know their contacts.

An admin decides what each womp may do, and AuthWomp holds the womps to that. An admin also says
which apps are **Part of WompLand**. An app that is not, and every
[agent](agents.md), asks the person first.

## Words

- A **destination** is a womp that accepts tokens. AuthWomp is one too, for a single
  scope, with [answers of its own](../apps/authwomp/ARCHITECTURE.md#emailing-someone-who-is-away).
- A **scope** is one thing a token allows at one destination.
- A **sign-in grant** is the refresh token a womp gets when a person signs in. It
  ends after 30 days.
- A **connection** is a grant that lasts until someone ends it. It works while
  the person is away. People see this word only for apps that are not part of WompLand,
  with a **Disconnect** button.

## Rules

1. AuthWomp issues every token. A womp never makes one or passes one on.
2. A token works at exactly one destination, for about 5 minutes.
3. Knowing an address never gives access. Private data needs a token or a session.
4. An app's own token never gives access to a person's private data by itself. The
   womp that owns the data also records which apps may read each item.
5. A womp sends tokens only to origins in its own settings. It never sends one to
   an address from a person or a feed, and never follows a redirect with one.
6. Receivers check tokens themselves, against AuthWomp's published keys.

## The token

A token is a signed JWT access token ([RFC 9068](https://www.rfc-editor.org/rfc/rfc9068)).
The header is `{"alg":"RS256","typ":"at+jwt","kid":"…"}`.

| Claim        | Value                                                                               |
| ------------ | ----------------------------------------------------------------------------------- |
| `iss`        | AuthWomp's issuer, `https://auth.wompland.com`                                      |
| `aud`        | The destination's address, such as `https://opml.wompland.com`. One string, no list |
| `client_id`  | The app that asked for the token                                                    |
| `sub`        | The person's account id. In an app's own token, the same value as `client_id`       |
| `scope`      | The scopes granted, separated by spaces                                             |
| `iat`, `exp` | When it was issued, and 300 seconds later                                           |
| `jti`        | A random id, for logs                                                               |

An app's own token has `sub` equal to `client_id`, as RFC 9068 recommends. The two
kinds cannot be mistaken for each other: AuthWomp makes both ids, account ids are
UUIDs, and client ids are 22 random characters.

A token carries no name, email or group. A receiver that needs those gets them
when the person signs in to it.

### What a receiver checks

In this order, in `@wompland/oidc-client`, so that no womp writes its own checks:

1. There is one `Authorization: Bearer` header. A token in a query string or a
   form is ignored.
2. `typ` is `at+jwt` and `alg` is `RS256`. Both are fixed in code, never taken from
   the token. An ID token fails here.
3. `kid` is present and names a published key, and the signature is right. (Only an ID token of
   another sign-in server may leave it out, when that server has one signing key.)
4. `iss` is the configured `OIDC_ISSUER`.
5. `aud` is a string equal to the receiver's own `APP_URL`. A list is refused.
6. `exp` has not passed and `iat` is not in the future, give or take 5 seconds.
7. `sub`, `client_id`, `scope` and `jti` are present.
8. `scope` holds the scope that the route names.
9. The token is of the kind the route needs, for a person or an app's own.

The route then gets the person, if there is one, and the calling app. It still
has to check the data itself: whether the item belongs to this person, or is
shared with this app.

| Answer | When                                                                                   |
| ------ | -------------------------------------------------------------------------------------- |
| 401    | The token is missing, or fails checks 1 to 7. `WWW-Authenticate` says `invalid_token`  |
| 403    | The token is good but fails check 8 or 9. `WWW-Authenticate` says `insufficient_scope` |
| 404    | The item does not exist, or is not this person's, or is not shared with this app       |
| 503    | The receiver has no usable keys, because it could not reach AuthWomp for over an hour  |

### Cached keys

A receiver keeps AuthWomp's keys in memory.

- It fetches them again when they are 10 minutes old, or when it meets an unknown
  `kid`. It does so for an unknown `kid` at most once every 30 seconds, so bad
  tokens cannot make it flood AuthWomp.
- When that fetch fails, it goes on with the keys it has, for up to an hour after
  the last successful one. It tries again at most once every 30 seconds. After the
  hour it answers 503.

`createRemoteJWKSet` of `jose` does only the first part: past its cache age, it refuses
every token when the fetch fails. `@wompland/oidc-client` therefore keeps the keys
itself, and checks ID tokens against the same ones.

## Getting a token

Only confidential clients can. A public client, such as the homepage, gets
`unauthorized_client`. A womp proves itself with a secret, as below, or with
[its own key](app-registration.md#signing-in-with-a-key).

### For a person

```
POST /token
Authorization: Basic <client id and secret>

grant_type=refresh_token
&refresh_token=<from the sign-in or the connection>
&resource=https://opml.wompland.com
&scope=opmlwomp.titles.read
```

`resource` ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)) names the
destination. The answer has `access_token`, `token_type`, `expires_in` and `scope`.
It has no ID token and no new refresh token. Without `scope`, the token gets every
scope the grant has for that destination.

AuthWomp checks all of these each time:

- The refresh token is this client's, and has not ended.
- The account exists and is not blocked.
- The person may use the calling womp **and** the destination (`userMayUse`).
- The grant has every scope asked for, and an admin still allows the app to have it.

### For the app itself

The same request with `grant_type=client_credentials` and no refresh token.
`resource` and `scope` are both required.

### Errors

| Error                 | When                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `invalid_target`      | `resource` is unknown or appears more than once, or the person may not use that womp                                                 |
| `invalid_scope`       | A scope is unknown, belongs to another destination, is of the other kind, or was not granted. AuthWomp never drops one silently here |
| `invalid_grant`       | The refresh token has ended, or the person may no longer use the calling womp                                                        |
| `unauthorized_client` | The client is public                                                                                                                 |

`invalid_grant` means "this grant is over", so a womp can tell the person to
reconnect. `invalid_target` means only this destination is closed, so the rest of a
connection goes on working.

### What does not change

A refresh request without `resource` answers as it does now, with an ID token and
the sign-in access token. `/userinfo`, `/apps` and `/email/:key` accept only that
access token, for the homepage too, and refuse an `at+jwt`. Destinations accept only
an `at+jwt`.

ID tokens and access tokens are signed with the same key, so `typ` keeps them
apart in both directions. `/end-session` must therefore accept only an ID token as
`id_token_hint`. Otherwise any destination could use a token it received to sign the
person out.

## Destinations and scopes

### Where they are registered

**Scope names are in code. Which app may have them is in `/admin`.**

A scope means something only because a route checks it, so it changes with the code.
An address or a permission differs between web01 and a developer's machine, and
client ids are random in each database, so those cannot be in code.

- `@wompland/domain` holds the scope names, as a type. A receiver that names a scope
  that does not exist fails the typecheck.
- AuthWomp holds a record from every scope to its destination, its kind and its plain
  words. The typecheck fails when a scope has no entry.
- `/admin` gains these settings on each app:
  - **API**: which destination this app is, if any, and its address. The address must
    equal the womp's `APP_URL`, and no two apps can have the same one.
  - **May ask for**: a checkbox for each scope.
  - **May keep a connection**: whether people can connect it (#124).

A destination is a registered app, so AuthWomp already knows who may use it. A new
app starts with none of these.

An app that has an address asks for these itself, and an admin approves them. See
[How a womp registers with AuthWomp](app-registration.md). For an app without one, an admin
types them.

The cost is that a new scope needs an AuthWomp release before any womp can use it.
Typing scopes into `/admin` would avoid that, but a typing mistake would then show
up only when a call fails.

### The scopes

Each scope belongs to one destination and is of one kind. An app's own token can
therefore never hold a scope that is meant for a person.

| Scope                        | Kind   | Allows                                                            | Asked for by | Issue            |
| ---------------------------- | ------ | ----------------------------------------------------------------- | ------------ | ---------------- |
| `opmlwomp.titles.read`       | person | See the names and addresses of your lists                         | RiverWomp    | #126             |
| `opmlwomp.lists.read`        | person | Read your lists, private ones included                            | ReaderWomp   | #127             |
| `opmlwomp.lists.write`       | person | Create lists, and change their feeds and folders                  | ReaderWomp   | #127             |
| `opmlwomp.lists.share`       | person | Let another womp read one of your private lists                   | ReaderWomp   | #128             |
| `opmlwomp.shared-lists.read` | app    | Read a private list that is shared with the app                   | RiverWomp    | #128, #130       |
| `riverwomp.list-uses.read`   | person | See which of your OpmlWomp lists you have rivers of               | OpmlWomp     |                  |
| `readerwomp.list-uses.read`  | person | See which of your OpmlWomp lists you read                         | OpmlWomp     |                  |
| `riverwomp.rivers.read`      | person | Read your rivers and their posts and icons, private ones included | ReaderWomp   | #129, #131, #138 |
| `riverwomp.rivers.write`     | person | Create private rivers, and remove them                            | ReaderWomp   | #129             |
| `riverwomp.lists.notify`     | app    | Say that a list changed                                           | OpmlWomp     | #130             |
| `authwomp.people.email`      | app    | Email people who may use it, with the templates that it may send  | SiteWomp     |                  |
| `tubewomp.titles.read`       | person | See the names and addresses of the OPML lists you publish         | RiverWomp    | #126             |
| `sitewomp.sites.read`        | person | See your sites and read their files                               | Agents only  |                  |
| `sitewomp.sites.write`       | person | Change and delete the files of your sites, and put that live      | Agents only  |                  |
| `pinwomp.pins.read`          | person | See your pins and tags, except private pins                       | Agents only  |                  |
| `pinwomp.pins.write`         | person | Add, change and delete your pins and tags, except private pins    | Agents only  |                  |

- **`titles.read` is separate from `lists.read`.** RiverWomp's form needs only names
  and addresses. With `lists.read`, RiverWomp could read every private list of anyone
  signed in to it, and the owner's choice of which lists to share would mean nothing.
- **`lists.share` is separate from `lists.write`**, because it gives a third womp
  access.
- **No scope makes a private list or river public.** That stays on the womp's own page.
- **`list-uses.read` is separate from `rivers.read`**, because OpmlWomp only links to the places that
  use a list, and needs none of their posts.
- **AuthWomp accepts one scope itself**, `authwomp.people.email`. Its `resource` is the issuer.
  AuthWomp knows the address of each person and sends the mail, so a womp that has news for
  someone who is away needs neither. An admin also picks which apps may send each template. See
  [Emailing someone who is away](../apps/authwomp/ARCHITECTURE.md#emailing-someone-who-is-away).
  No app can say that it is AuthWomp's API, and no person's token works there.
- **App passwords for NetNewsWire** belong to ReaderWomp and stay there. They stop
  when AuthWomp refuses the person's connection, which ReaderWomp finds out within about
  10 minutes. See [its architecture](../apps/readerwomp/ARCHITECTURE.md#when-someone-loses-access).

AuthWomp knows all of them, also those whose issue is not built yet. Such a scope does
nothing: `/admin` offers it only for AuthWomp, a womp that has an API here and an app that asks for
it, and no route accepts it. If later issues find that a scope should be split, this table
changes with them.

OpmlWomp's list page asks RiverWomp which feeds are broken, and that call has no
token. RiverWomp therefore says nothing there about a list or feed that only private
rivers use, so its owner does not see those problems in OpmlWomp either. Showing them
would need one more person scope.

## Grants

### Sign-in grants

A womp names the scopes it needs in its normal sign-in request to `/authorize`. No
page is shown, as now. The grant works only as long as the sign-in does, and it is
for womps that call another one while the person is using them.

`/authorize` keeps every scope it knows that is for a person, also one the app may not
have. `/token` checks what the app may have each time it issues a token. A scope that an
admin allows therefore works from the next token on, without a new sign-in, and one
that an admin takes away stops there. The `scope` in the token response names only what
the app may have now. An error at `/authorize` would stop everyone from
signing in to a womp because of one missing checkbox. `/authorize` answers
`invalid_target` when it is sent `resource`, because each scope already names its
destination.

A session from before a womp asked for a new scope does not have it. The session
cookie therefore records which scopes were asked for. When they differ from what the
womp asks for now, the womp treats the cookie as no session. Loading a page then
signs the person in again through AuthWomp, usually without a click. This happens
once for each session, so a scope that was never granted cannot cause a loop.

### Connections

ReaderWomp has to work for months without a visit. It asks for `offline_access`, the
OpenID Connect scope for this purpose, together with the scopes it needs.

**For an app that is part of WompLand, a connection starts without a page.** An admin ticks
**Part of WompLand** on the app's page in `/admin`. It is off for a new app, and an app's
document cannot ask for it.

1. ReaderWomp finds that it has no connection for the person, or that AuthWomp refuses the
   one it has. It sends the browser to `/authorize` with `offline_access` and `prompt=none`.
2. AuthWomp answers with a code. The person sees nothing of it.
3. ReaderWomp trades the code for tokens. The refresh token is the connection's.
4. ReaderWomp checks that the ID token names the person who is signed in to
   ReaderWomp, then stores the refresh token in its database. Without that check,
   someone could attach their connection to another person's account.

In step 1, ReaderWomp also sends the person's account id as `login_hint`. If someone else is
signed in to AuthWomp in that browser, AuthWomp answers `account_selection_required` and
makes nothing. Without that, the other person's connection would be replaced by one that
ReaderWomp then throws away in step 4.

`@wompland/oidc-client` does this with `connectSilently` for a womp that names
`connectionScopes`. The womp's sign-ins do not ask for those scopes. It tries once a minute
at most, so a connection that keeps failing shows what is wrong and never goes round for ever.

**When an admin approves another scope for such an app, its connections have it at once**,
also those from before the app was part of WompLand. Nobody connects again.

**For any other app, the person agrees on a page first.** A sign-in ends by itself, and the
person is there while it is used. A connection has neither limit, so someone who lets
another app in should see it start:

> **Connect OtherReader?**
>
> OtherReader will be able to do this, even when you are not using it:
>
> **In OpmlWomp**
>
> - Read your lists, private ones included
> - Create lists, and change their feeds and folders
> - Let another womp read one of your private lists
>
> **In RiverWomp**
>
> - Read your rivers and their posts and icons, private ones included
> - Create private rivers, and remove them
>
> You can disconnect it at any time on your account page.
>
> **[Connect]** [Cancel]

AuthWomp always shows the page, also for someone who is already connected, so that nothing
is added without being shown. **Cancel** goes back with `access_denied`. With `prompt=none`
the answer is `consent_required`. A womp then links to `/auth/connect`, which leads to the
page. ReaderWomp does so with an AuthWomp where it is not ticked as part of WompLand.

The page names only what the app may have, and the connection gets no more than that.
When an admin allows more later, the person has to connect again.

An app that may not keep a connection, or may have none of the scopes it asks for, does
not get `offline_access`, and signs the person in as usual.

There is one connection for each person and app. Connecting again replaces its scopes
and its refresh token when the code is redeemed, so an attempt that is given up
changes nothing.

The refresh token stays the same when it is used, like a sign-in grant's. RFC 9700
asks for replacement on every use only from public clients. A stolen one is useless
without the womp's secret or key, which it never keeps in its database.

AuthWomp stores the person, the app, the scopes, a hash of the refresh token, and
when the connection was made and last used. The destinations follow from the scopes,
so they are not stored a second time.

### On the account page

A **Connected apps** card lists each connection by the app's name, with the same words
as the page above, when it was connected and last used, and **Disconnect**. Sign-in
grants are not listed, because they end by themselves. Apps that are part of WompLand are not
listed either. Without other apps there is no card.

### What ends a grant

| What happens                                           | Sign-in grant              | Connection                 |
| ------------------------------------------------------ | -------------------------- | -------------------------- |
| The person signs out of AuthWomp, or of any womp       | Ends, in that browser      | Continues                  |
| 30 days pass                                           | Ends                       | Continues                  |
| The person clicks **Disconnect**, for another app      | Continues                  | Ends                       |
| An admin blocks the account, or the account is deleted | Ends                       | Ends                       |
| The app is deleted from AuthWomp                       | Ends                       | Ends                       |
| The person loses access to the calling womp            | No tokens until it is back | No tokens until it is back |
| The person loses access to a destination               | No tokens for that one     | No tokens for that one     |
| An admin unticks a scope                               | No tokens with that scope  | No tokens with that scope  |
| An admin unticks **May keep a connection**             | Continues                  | No tokens until it is back |

Each of these stops new tokens at once. A token that was already issued goes on
working until it expires, **for up to about 5 minutes**. Receivers do not ask
AuthWomp about each call, so this delay is the price of working through a short
AuthWomp outage. After unblocking, the person connects again. A womp that is part of WompLand
gets its new connection by itself when they open it.

## An app reading a private list

This is how #128 and #130 use an app's own token.

1. Ada lets RiverWomp read a private list, on the list's page in OpmlWomp or through
   ReaderWomp with `opmlwomp.lists.share`. OpmlWomp records RiverWomp's client id with
   that list.
2. RiverWomp asks for the list at its normal address, with its own token for
   `opmlwomp.shared-lists.read`.
3. OpmlWomp checks the token, then looks for RiverWomp's client id on that list.
   Without a match it answers 404, exactly as for a list that does not exist.

These details matter:

- **A bad token gets 401 at every list address**, whether the list is public, private
  or missing. The 401 then says nothing about the list, and RiverWomp can tell a token
  problem from a share that has ended. A request without a token gets 404 for a
  private list.
- **The answer names the list's owner.** RiverWomp's token opens lists of many people,
  so RiverWomp must not show one to the wrong person. OpmlWomp sends the owner's
  account id in a `Wompland-Owner` header, only to an app the list is shared with. A
  river shows a private list only when the river belongs to that same account. For
  anyone else the list is "not found".
  The header comes only with a private list. A public one has none, also when it is shared
  with the app, and any river may show it. A 304 has the header too.
- **Private answers are never cached by others.** They carry
  `Cache-Control: private, no-store` and `Vary: Authorization`.
- **A renamed owner does not break it.** RiverWomp will not follow a redirect with its
  token, so OpmlWomp answers an app at the list's old address directly, for a public list too.
- **The owner can open the address** in a browser where they are signed in to OpmlWomp. That
  answer has no `Wompland-Owner`.
- **A list's includes are fetched without the token**, even from OpmlWomp's origin, because
  whoever wrote the list chose them. So a private list that another list includes is not read.
- **RiverWomp asks without a token first.** Only when OpmlWomp itself answers 404 does it ask
  again with its token, so public lists need no token and never wait for one. A list that it knows
  to be private is asked for with the token first.
- **A 404 from OpmlWomp ends what RiverWomp shows of a list**, for everyone. Its owner reads why on
  the river's page. The stored posts stay for 30 days, so the river is back at once when the list is
  shared again. When OpmlWomp or AuthWomp fails in another way, the river keeps what it has.
- **`GET /shared/opml-lists` marks a private list with `private: true`**, so RiverWomp makes a
  private river of it from the start.

### Telling an app that a list changed

OpmlWomp calls RiverWomp with its own token for `riverwomp.lists.notify`:

```http
POST /api/list-changes
Content-Type: application/json

{ "url": "https://opml.wompland.com/l/ada/blogs.opml" }
```

The body is a `ListChangeNotice` in `@wompland/domain`. It says only that this app should ask for the
list again, for one of these reasons:

- The list, or something in it, changed.
- It was shared with the app, or no longer is.
- It was made private or public, or deleted.

RiverWomp accepts only addresses on the origin of its own `OPMLWOMP_URL`. Which app calls does not
matter, since an admin approves the scope for OpmlWomp alone. It answers 204 at once, also for a list
that nobody follows there, and then fetches the list itself, at most once in 5 seconds. What it gets
decides: a 404 means that it may no longer read the list.

OpmlWomp sends a notice for every change to a list that is shared with the app, public or private.
Several can come close together. It does not wait for the answer, logs a failure and does not try
again, so an app must go on polling. The address is the current one. An app that follows the list at
an old username or slug finds out when it polls.

### How womps name each other

A womp already has the others' addresses in its settings, such as `OPMLWOMP_URL`. One
that gives access to an app also gets that app's client id, such as
`RIVERWOMP_CLIENT_ID` in OpmlWomp's settings. It uses the two to show the app's name,
to compare with the token's `client_id`, and to know where to send notices. When
ReaderWomp shares a list, it names RiverWomp by its address, and OpmlWomp looks up the
client id. An app that is not in the settings cannot be given access, and one that is taken
out of them loses it.

RiverWomp says which womp made a private river, and gets the name in the same way. An app
needs no place in the settings to make one, so another goes by the host in its client id, or
as "another app". It never shows a name that an app gives itself.

## Calling another womp

`@wompland/oidc-client` does this in #125:

- A womp creates a caller for each destination from its settings. The caller takes a
  path, never a full address, and refuses a path that leads to another origin.
- It does not follow redirects. Any redirect is an error.
- It sends a token only when the token is an `at+jwt` whose `aud` is the destination.
  An AuthWomp from before #122 ignores `resource` and answers with a sign-in access
  token, which must not leave the womp this way.
- It keeps tokens in memory, by grant, destination and scopes, until 30 seconds before
  they expire. Calls that arrive together share one request to AuthWomp.
- On a 401 it drops the token and tries once more with a new one.
- Tokens and refresh tokens never go into logs or traces. A receiver may log `jti`,
  `client_id` and the scope.

Calls with a token never go through `@wompland/outbound`, which is for addresses that
people supply.

## Signing keys

A key's state follows from times stored with it. Only starting the yearly rotation runs on
a schedule.

| State    | From                        | Until                       | In the JWKS | Signs |
| -------- | --------------------------- | --------------------------- | ----------- | ----- |
| Next     | it is created               | 24 hours later              | yes         | no    |
| Active   | 24 hours after its creation | the next key becomes active | yes         | yes   |
| Retiring | the next key became active  | 24 hours later              | yes         | no    |
| Retired  | then                        |                             | no          | no    |

Receivers fetch keys at least every 10 minutes while they are in use, and the longest
token is an ID token of one hour, so 24 hours is ample for both waits. The first key
of a new database is active at once.

**Planned rotation.** AuthWomp starts one by itself when the active key has signed for a
year. An admin can start one sooner with **Rotate signing key** in `/admin`. Either way
the rest happens by itself over two days.

**Leaked key.** An admin clicks **Replace leaked key** in `/admin`. AuthWomp deletes
every key it has, because they were stored together, and signs with a new one at once.
Receivers fetch the new keys when they meet the new `kid`, and drop the old ones then,
or within 10 minutes. A receiver that cannot reach AuthWomp trusts the old key for up
to an hour, so restart the womps to be sure. Calls that fail meanwhile are retried with
a new token. People stay signed in.

**Sign-out hints** can be older than any published key. Once a key is replaced it never
signs again, so AuthWomp deletes its private half and keeps the public half, to go on
recognizing hints it signed. After a leak nothing is kept, so nobody can use the leaked
key to make hints. AuthWomp then asks the person before it signs them out, as it does
for any hint it cannot check.

## Threats

| Threat                                                         | Answer                                                                                                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A womp sends a token it received on to another womp            | `aud` names one destination, and every other one refuses it                                                                                                                           |
| A token leaks from a log, a proxy or a crash report            | It lasts 5 minutes, at one destination, for a few scopes. Tokens are never logged                                                                                                     |
| A person or a feed names an address, to be sent a token        | Tokens go only to origins in settings, and never through a redirect                                                                                                                   |
| A womp is taken over                                           | It gets only the scopes an admin ticked, for people who signed in to it or connected it, and items shared with it. An admin gives it a new secret and takes its scopes away           |
| A womp that is part of WompLand is taken over                  | It can also start a connection for anyone who is signed in to AuthWomp, may use that womp and visits it, because nobody has to click. It still gets only the scopes an admin approved |
| An app reads private data with its own token                   | App scopes never cover a person's data. The owner of the data also checks its record of shares                                                                                        |
| A person follows someone else's private list through RiverWomp | RiverWomp compares the list's owner with the river's owner                                                                                                                            |
| Someone guesses which private items exist                      | 404 is the same for "missing" and "not yours", and 401 depends on the token alone                                                                                                     |
| An ID token is used as an access token, or the reverse         | `typ` and `aud` are checked everywhere, `/end-session` included                                                                                                                       |
| A forged token, such as one with `alg: none` or its own key    | The algorithm is fixed, and keys come only from the configured issuer's JWKS                                                                                                          |
| AuthWomp's database leaks                                      | Refresh tokens and secrets are hashes. The signing key is in there, so replace it at once                                                                                             |
| A womp's database leaks                                        | A refresh token needs the womp's secret or key, which is not in the database                                                                                                          |
| A connection is attached to the wrong account                  | ReaderWomp compares the ID token's `sub` with its session, on top of `state` and PKCE                                                                                                 |
| Someone is tricked into clicking **Connect**                   | The page cannot be framed, its form checks the origin, and it lists what is allowed                                                                                                   |
| AuthWomp is down                                               | Tokens in use and cached keys go on working. New tokens wait. Womps say so and keep their stored data usable                                                                          |

Two risks remain. A stolen token works until it expires, because nothing ties it to
the womp that asked for it. All calls use TLS, and tying tokens to a key (DPoP) can be
added later without changing the claims above. A womp that holds a connection can also
do all that the connection allows, whether or not the person asked for it just then.

## Moving `/shared/opml-lists`

RiverWomp's call to `GET /shared/opml-lists` at OpmlWomp and TubeWomp now carries the
person's sign-in access token. It moves to `opmlwomp.titles.read` and
`tubewomp.titles.read`. The address and the answer stay the same.

Each step works with the versions before and after it, so there is no need to deploy
two womps at the same moment.

| Step | Deploy                                                                                                    | State afterwards                                             | To go back                     |
| ---- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------ |
| 1    | AuthWomp with #122, then with #123                                                                        | It can issue the new tokens. Nothing asks yet                | Deploy the older AuthWomp      |
| 2    | No deploy. In `/admin`, set the API of OpmlWomp and TubeWomp, and tick RiverWomp's two scopes             | RiverWomp may ask                                            | Untick them                    |
| 3    | OpmlWomp and TubeWomp, in any order. They accept the new token and the old one                            | RiverWomp still sends the old one                            | Deploy the older one           |
| 4    | RiverWomp. It asks for the scopes at sign-in and sends only the new token                                 | Each person is signed in again once, usually without a click | Deploy the older RiverWomp     |
| 5    | OpmlWomp and TubeWomp, as soon as their logs show no old tokens for a day. They accept only the new token | The move is done                                             | Deploy the version from step 3 |
| 6    | No deploy. Remove `bearerSubject` from `@wompland/oidc-client`                                            | One way remains                                              |                                |

- **The order matters in two places.** With step 4 before step 2 or 3, RiverWomp's form
  says that it cannot reach the lists, and a list address can still be typed in. With an
  AuthWomp up to 1.10, a person who signed in to RiverWomp before step 2 was done has to
  sign out and in once, because their sign-in was granted no scopes.
- **In step 2** the addresses are `https://opml.wompland.com` and
  `https://tube.wompland.com`, exactly as in RiverWomp's `OPMLWOMP_URL` and
  `TUBEWOMP_URL`.
- **For step 5**, search the logs of OpmlWomp and TubeWomp for `Took the access token of a
sign-in`. The line is written for each old token.
- **In step 3 the token's form decides how it is checked.** One that is a JWT gets the
  new checks only. When it fails them, it is not tried as an old one.
- **Do step 5 soon after step 4.** After it, a RiverWomp from before step 4 no longer
  gets lists, so go back in the opposite order.
- **Going back in step 1 stays safe after step 4.** RiverWomp's form then offers no
  lists until AuthWomp is new again, and sign-in goes on working. AuthWomp keeps the new scopes
  in columns of their own. The older version reads the existing `scopes` column
  strictly, and would fail on a name it does not know.
- **A form that is open during step 4 may have to be filled in again**, because its
  session is replaced.

### The order after that

1. AuthWomp with #124. Nothing uses it until ReaderWomp exists.
2. For each new scope: AuthWomp, then the destination, then the caller. Then, in `/admin`,
   approve the destination when it had no API before, and after that the caller. The caller
   says that it cannot reach the destination until it is approved. Nobody has to sign in again.
3. For private lists: RiverWomp with private rivers (#129) and OpmlWomp with private
   lists (#128), in any order, then RiverWomp with #130. Until then, a private list
   shared with RiverWomp answers it 404, which reveals nothing. The steps in `/admin` are in
   [RiverWomp's deploy README](../apps/riverwomp/deploy/README.md#reading-private-lists).
4. ReaderWomp, when RiverWomp has its posts API (#131). The steps are in
   [its deploy README](../apps/readerwomp/deploy/README.md#what-the-other-womps-need).

## Third-party apps later

All apps that sign people in are first-party today, and admins register them. Agents such as
Claude are the one kind of outside app, and [How agents sign in to a womp](agents.md) has their
rules. Opening sign-in to others needs the following. None of it changes the token or a receiver's checks.

- **A consent screen for every sign-in**, not only for connections. The **Connect** page
  and the plain words for each scope are the start of it. It would remember what a
  person agreed to.
- **Replacing refresh tokens on use** for public clients, or tying tokens to a key with
  DPoP (RFC 9449).
- **Registration and review** of apps, with limits on requests for each.
- **Sharing with any registered app.** Womps would ask AuthWomp for the list of apps,
  in place of client ids in settings.
- **A revocation endpoint** (RFC 7009), so an app can end its own connection. It would
  also suit ReaderWomp's "unlink".
- **A different `sub` for each third-party app**, so that apps cannot compare accounts.
  Womps rely on sharing one `sub`, so they keep it.

## What was not chosen

- **Asking AuthWomp about each token** (introspection, RFC 7662) would end a revoked
  grant at once. Every call would then need AuthWomp to be up, and wait for it.
- **A shared secret between each pair of womps** has no person, scope or expiry in it,
  and every new womp adds more secrets.
- **Token exchange** (RFC 8693), where a womp trades a token it received for another.
  No planned call needs a chain like that. `Wompland-Owner` covers the one case that
  came close.
- **Asking before one womp connects to another.** The page asked people to understand how
  WompLand is divided, to say yes to what they came for. An admin has already decided what
  each womp may do.
