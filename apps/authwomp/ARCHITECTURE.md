# AuthWomp architecture

AuthWomp is the OpenID Connect provider for WompLand. A person has one
WompLand account and uses it to sign in to every Womp. AuthWomp stores no
passwords: people sign in with GitHub, WordPress.com, an emailed link, or a
passkey they added while signed in. Apps that admins register sign people in
with the OIDC authorization code flow.

It began as oidc-proxy-server, a private project that no longer exists,
rewritten in TypeScript on Hono. What changed, and why:

- Signing keys, codes and sessions live in SQLite, so a restart does not
  invalidate every token or lose sign-ins in progress.
- PKCE (S256) is required, `nonce` is supported, and the token endpoint
  returns an access token that `/userinfo` accepts.
- Accounts are matched only on email addresses the sign-in service says are
  verified. The old server matched on any email GitHub returned.

## Shape

The protocol is written by hand on Hono, not built on a full OIDC library such
as `oidc-provider`. AuthWomp supports one flow (authorization code with PKCE)
for clients that admins register, so the hand-written surface is small:
discovery, JWKS, authorize, token, userinfo, end session. `oidc-provider` is built on Koa,
and its interaction and adapter APIs would take more code to fit into Hono
than the protocol itself. `jose` signs and verifies tokens, and
`@simplewebauthn/server` checks passkeys.

```
src/
  main.ts                 entry: imports server/main.ts
  core/                   pure logic, no I/O, unit tested
    ids.ts                branded ids and random token helpers
    account.ts            User, Identity, UpstreamProfile, resolveAccount()
    profile.ts            every profile rule: missingFromProfile(), display
                          name and username parsing, checkName(),
                          checkUsername(), checkPrimaryEmail(), emailOf(),
                          usernameSuggestions(), and the messages they give
    authorize.ts          parseAuthorizationRequest() -> AuthorizationRequest
    access.ts             Group, AppAccess, mayUse(): who may use an app
    client.ts             Client, redirect URI matching, authenticateClient()
    client-authentication.ts
                          Authentication: public, a secret or keys, and how
                          each is checked
    client-document.ts    parseClientDocument(): what an app asks for, read from
                          its document
    client-changes.ts     reviewOf(), what an app asks for that is not approved,
                          and approve()
    signing-key.ts        statusOfKeys(): what each signing key is for now
    destinations.ts       what each womp scope means, personScopesIn(),
                          scopesForToken()
    agent.ts              isAgent(), AgentGrant, parseAgentDocument(), and which MCP
                          server and redirect URI an agent may name
    connection.ts         Connection, startsConnection(), and permissionsOf():
                          scopes in words, for each womp
    pkce.ts               verifyPkce()
    claims.ts             claimsFor({ user, identities, groupNames }, scopes)
    errors.ts             OAuthError (code, description, redirectable)
    email-template.ts     EmailTemplate: placeholders, required fields, rendering
  server/
    main.ts               reads config, wires dependencies, serves
    config.ts             zod-parsed environment, the only reader of process.env
                          (the OpenTelemetry SDK reads its own OTEL_* variables)
    metrics.ts            AuthMetrics: the counters AuthWomp records
    app.ts                createApp(deps): middleware and route groups
    store/                node:sqlite; the only owner of persisted state.
                          store.ts opens the database and holds one class for
                          each kind of data: accounts, groups, clients,
                          client documents,
                          sessions, grants, connections, agent grants,
                          tickets, email
                          sends, email templates, template sends, signing
                          keys
    client-documents.ts   ClientDocuments: fetches the documents of apps and
                          compares them with what is approved
    keys.ts               SigningKeys: create, sign, publish JWKS, rotate, replace
    every-day.ts          everyDay(): rotates the signing key when it is due, and
                          reads the documents of apps
    session.ts            browser session cookie for AuthWomp itself
    oidc.ts               /.well-known/openid-configuration, /jwks, and the
                          routes of the next three
    authorize.ts          /authorize, and the answer to its connect page
    token.ts              /token
    agent-token.ts        tokens for agents, for /token
    agent-documents.ts    AgentDocuments: reads the documents of agents
    fetch-document.ts     fetchDocument(): for both kinds of documents
    destination-token.ts  tokens for calling another womp, for /token
    bearer.ts             /userinfo and /apps, for an access token
    claims.ts             claimsOf(): gathers what claimsFor needs from the store
    send-email.ts         POST /email/:key and /people/:id/email/:key: an app
                          sends an email template
    apps.ts               userMayUse(), and appsFor(): a person's app menu
    end-session.ts        /end-session: RP-initiated logout
    login.ts              /login, /logout, passkey sign-in, and the routes of
                          the next two
    email-login.ts        sign-in by email link
    provider-login.ts     sign-in with GitHub or WordPress.com
    complete-sign-in.ts   completeSignIn(): where both of those end
    account-steps.ts      continueAfterSignIn(): the welcome page first while
                          a profile is missing something
    welcome.ts            /account/welcome: asks for it, then continues
    profile.ts            core/profile.ts with the store: missingSteps(),
                          usernameCheck(), saveUsername(), savePrimaryEmail()
    account.ts            /account: profile, linked sign-ins, passkeys;
                          /account/apps: the app menu's items
    notices.ts            the messages /account shows after a change
    admin.ts              /admin, for admins only; its parts are
                          admin-agents.ts, admin-clients.ts,
                          admin-client-documents.ts,
                          admin-email-templates.ts,
                          admin-groups.ts, admin-keys.ts, admin-people.ts
    providers/            github.ts, wordpress.ts: OAuthProvider
    mail/                 mailer.ts, smtp.ts, brevo.ts, console.ts
  ui/                     hono/html pages and the Layout
  client/                 browser code built by Vite: styles.css (Tailwind,
                          DaisyUI, the AuthWomp theme), app-menu.ts,
                          passkeys.ts and username-check.ts
  public/                 brand files copied from sites/branding
```

## Domain

```ts
type UserId = string & { readonly __brand: 'UserId' };
type ClientId = string & { readonly __brand: 'ClientId' };

interface User {
  id: UserId;
  name: string;
  username?: string; // unique, missing until picked
  picture?: string;
  primaryEmail?: string; // chosen on /account; see emailOf
  isAdmin: boolean;
  createdAt: string;
  blockedAt?: string; // set while an admin has blocked the account
}

type ProviderId = 'github' | 'wordpress' | 'email';

/** One way a user signs in. `subject` is the provider's id for the person:
 *  the numeric account id for GitHub and WordPress.com, the address for email. */
interface Identity {
  userId: UserId;
  provider: ProviderId;
  subject: string;
  verifiedEmails: string[]; // lowercased
  username?: string;
  profileUrl?: string;
  createdAt: string;
}

/** What a sign-in service told us, before it is attached to a user. */
interface UpstreamProfile {
  provider: ProviderId;
  subject: string;
  name?: string;
  username?: string;
  picture?: string;
  profileUrl?: string;
  verifiedEmails: string[];
}

interface Passkey {
  credentialId: string;
  userId: UserId;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  name: string;
  createdAt: string;
}

interface Client {
  id: ClientId;
  name: string;
  redirectUris: string[]; // exact match, no wildcards
  authentication: Authentication;
  access: AppAccess;
  homeUrl?: string; // where the app menu sends people
  logoUrl?: string;
  api?: ClientApi; // which womp API it is, and the address tokens name
  mayAskFor: WompScope[]; // at other womps; empty for a public client, unused for an agent
  mayConnect: boolean; // whether people can connect it; false for a public client
  isPartOfWompLand: boolean; // connects without asking; only an admin sets it
  createdBy: UserId;
  createdAt: string;
}

/** How an app proves that it is itself. A public one signs people in with PKCE alone. */
type Authentication =
  | { kind: 'public' }
  | { kind: 'secret'; hash: string }
  | { kind: 'keys'; keys: ClientKey[] }; // approved, for ES256

interface Group {
  id: GroupId;
  name: string;
  isDefault: boolean; // exactly one group is
}

type AppAccess = { kind: 'everyone' } | { kind: 'groups'; groupIds: GroupId[] };

interface AuthorizationRequest {
  client: Client;
  redirectUri: string;
  scopes: Scope[]; // always includes 'openid'
  wompScopes: WompScope[]; // what it asks to do at other womps, allowed or not
  connects: boolean; // asks for a connection, so the connect page may be shown
  state?: string;
  nonce?: string;
  codeChallenge: string; // S256 only
}

/** One for each person and app. */
interface Connection {
  userId: UserId;
  clientId: ClientId;
  wompScopes: WompScope[];
  connectedAt: string;
  lastUsedAt?: string;
}
```

### Account resolution

`resolveAccount` is pure: the route gathers what it needs from the store and
applies the decision.

```ts
type AccountDecision =
  | { kind: 'signIn'; userId: UserId } // identity already known
  | { kind: 'link'; userId: UserId } // attach the identity to this user
  | { kind: 'create'; isAdmin: boolean } // new user, admin if first
  | { kind: 'conflict'; ownerId: UserId }; // linking an identity another user owns

function resolveAccount(input: {
  profile: UpstreamProfile;
  identityOwner: UserId | undefined; // who owns (provider, subject), if anyone
  linkingUser: UserId | undefined; // set when adding a sign-in from /account
  verifiedEmailOwners: UserId[]; // users with any identity verified for these emails
  userCount: number;
}): AccountDecision;
```

1. A known identity signs in as its owner, or is a `conflict` when someone
   else is linking it.
2. While linking, a new identity is attached to the linking user.
3. Otherwise, a verified email that exactly one user holds attaches the new
   identity to that user. Two or more owners match no one.
4. Otherwise a new user is created. The first user is an admin.

Verified emails come from GitHub's `/user/emails` (entries with
`verified: true`), WordPress.com's `email_verified`, and the address an email
link was sent to.

A passkey is not an identity: it carries no email or name. A signed-in user
adds passkeys from `/account`, and a passkey sign-in goes straight to its
owner. Because a passkey is the whole sign-in, AuthWomp requires user
verification (a PIN or biometric check) when one is added and each time it is
used.

A signed-in user can remove any of their identities and passkeys from
`/account`, except the last one: `canRemoveSignIn` keeps at least one way to
sign in. Linking can happen automatically through a verified email, so
removing is how a person detaches a sign-in they did not add or no longer
control. A removed identity is forgotten, so signing in with it again is
treated like any new sign-in.

### Blocking and deleting accounts

An admin can block a person from their page in `/admin`, to stop spam and
keep a way back. A blocked person is one whose `blockedAt` is set; there is
no other status. Blocking ends their sessions, connections and agent grants and revokes their
codes, access tokens and refresh tokens, in one transaction, so every app's next call with
those tokens gets `invalid_token` or `invalid_grant`. Every way to sign in
(a provider, an email link, a passkey) ends in `Sessions.start`, which throws
`AccountBlockedError` for a blocked account, so no session starts and the
person sees "This account is blocked." Unblocking clears `blockedAt`; the
person then signs in as before, and connects their apps again.

Deleting is for good, such as to reset a test account. After a confirmation
page, `Store.deleteAccount` removes the user, their identities, passkeys,
group memberships, sessions, codes and tokens, connections, agent grants, template sends and tickets, in
one transaction. The apps and email templates they created stay, and
`created_by` passes to the admin who deleted them, so it always names an
account that exists. Signing in again with the same provider or email makes a
new account with a new id. Data in other Womps, such as TubeWomp pipes and
RiverWomp rivers, is not removed and stays keyed to the old id.

An admin cannot block or delete their own account. Since the admin acting is
then always left, this also keeps the last admin.

### Groups and access

A person can be in any number of groups. A new account joins the default
group. A new database starts with Guest (the default), Standard and Premium,
and admins can rename, add and delete groups, and choose another default.

Each app is open to everyone, or only to chosen groups. `mayUse` decides, and
admins may use every app. A new app has no groups, so only admins can use it
until one of them opens it. AuthWomp checks access itself, so no app needs its
own list of people:

- `/authorize` sends someone without access back with `access_denied`.
- `/token` refuses their codes and refresh tokens with `invalid_grant`.
- `/userinfo` and `/apps` refuse their access tokens.

An app that asks for the `groups` scope gets the names of the person's
groups in a `groups` claim. Admins can rename groups, so an app that keys on
a name breaks when that group is renamed: use the claim for simple gates,
such as "is in Beta", that an admin sets up for the app on purpose.

### Apps that describe themselves

An app that has an address publishes a document at `/auth/client.json` there, which says
what it is and what it asks for. [How a womp registers with
AuthWomp](../../docs/app-registration.md) has the whole design. In short:

- What an admin approved is in the `Client`, and everything AuthWomp does goes by that. The
  document is kept apart, in `client_documents`, with its address and why it could last not
  be used.
- `reviewOf` works out what is in the document and not approved, each time it is needed.
  Nothing stores the difference, so it cannot be out of date.
- The approve form carries the list of changes that its page showed. AuthWomp works the
  list out again from the stored document, and approves only when the two are the same.
- AuthWomp reads every document at start and once a day, and an app's document when an admin
  opens the app or the list of apps. The list waits at most 2 seconds for them. Only a changed home page or logo then applies by itself. What needs an admin
  is named above the list of apps and logged, as is each difference from the document before.
- What an app no longer lists stays approved, until an admin takes it away.
- An app without an address has its settings typed into a form. So do all public apps.

### Connections

A sign-in's refresh token lasts 30 days. An app that works for a person while they
are away, such as one that syncs in the background, asks for `offline_access` too.
When an admin has ticked "May keep a connection" and the app gets at least one womp
scope, `/authorize` starts a connection.

For an app that an admin has made "Part of WompLand", it answers with a code at once, because
[WompLand is one app](../../docs/authorization.md#one-app-with-different-parts). `/token` gives
its connections every scope that is approved now, and `/account` does not list them.

For any other app it first shows a page that says what the app will be able to do. **Connect**
posts back to the same `/authorize` URL, which is checked again and answered with a
code, or with the page again when the person or the scopes are not the ones it showed. **Cancel** answers `access_denied`.

When the app may not keep a connection, or gets no womp scope, `offline_access` is left out and
the sign-in goes on as usual.

The code starts a connection in place of a sign-in refresh token. It has no expiry
and its refresh token, stored hashed, stays the same. There is one for each person
and app, so connecting again replaces it. It ends when the person clicks
**Disconnect** on `/account`, when its code is used a second time, or when the
account or the app is deleted or the account is blocked. While the person may not
use the app, or the app may not keep connections, it gives no tokens. Signing out in
the browser does not end it.

### Agents

An agent is an outside app, such as Claude, that a person connects to a womp's MCP server.
[How agents sign in to a womp](../../docs/agents.md) has the whole design. In short:

- It is a public client whose id is the address of its document (`isAgent` in `core/agent.ts`).
  Nobody registers it: `/authorize` reads the document of a new agent for someone who is signed
  in, and stores the agent when they agree. `AgentDocuments` reads the document again once a day,
  for new redirect URIs.
- `/authorize` answers an agent with a page until the person has answered the page that names the
  agent's site. It ignores `prompt=none`, and shows errors itself. Without a session it goes to
  `/login`, whatever the request is.
- `/authorize` needs a `resource`, which is the `/mcp` address of one womp, and always shows a page.
  It does not need `openid`, and gives no ID token.
- Each time a person agrees makes one row in `agent_grants`. The refresh token is the id of that
  row and a secret. Each use replaces it. The next one is an HMAC of the last one with a key in the
  row, so an agent that lost the answer gets the same one again for a minute. Any other
  old one ends the grant.
- The access token lasts 15 minutes and has the `/mcp` address as `aud`.

## Protocol

- **Discovery** is at `/.well-known/openid-configuration`, and the same at
  `/.well-known/oauth-authorization-server` for MCP clients. It lists only what is implemented: `response_types_supported:
["code"]`, `authorization_response_iss_parameter_supported`, `client_id_metadata_document_supported`, `grant_types_supported: ["authorization_code", "refresh_token",
"client_credentials"]`,
  `code_challenge_methods_supported: ["S256"]`, `prompt_values_supported:
["none"]`, scopes `openid profile email groups offline_access` and every womp scope,
  `token_endpoint_auth_methods_supported: ["client_secret_basic",
"client_secret_post", "private_key_jwt", "none"]`,
  `token_endpoint_auth_signing_alg_values_supported: ["ES256"]`, `id_token_signing_alg_values_supported:
["RS256"]`.
- **Authorize** (`GET /authorize`). An unknown `client_id` or a `redirect_uri`
  that is not registered shows an error page and never redirects. Every other
  error redirects to the client with `error` and `state`. An [agent](#agents) never gets such a
  redirect. Without a session it
  redirects to `/login?return_to=<this /authorize URL>`. With one, for an
  account that is missing a username or a verified email, it redirects to
  `/account/welcome?return_to=<this /authorize URL>` (see
  [Finishing an account](#finishing-an-account)). Otherwise it issues a
  code. Registered clients are first-party, so a sign-in has no consent screen.
  Only an [agent](#agents) and the [connection](#connections) of an app that is not part of WompLand ask first. Every redirect back to a client has
  `iss` (RFC 9207).
  `prompt=none` never shows a page to an app (see [Silent sign-in](#silent-sign-in)).
  Other `prompt` values, such as `login` and `consent`, are ignored.
- **Codes** are random, stored as a SHA-256 hash, single use, and expire after
  60 seconds. A second use of a code is refused and revokes the access token
  and refresh token its first use issued, since a reused code means it
  leaked. Redeemed code hashes are kept until those tokens would have expired.
- **Token** (`POST /token`) checks client authentication (Basic, POST, a statement
  signed with an approved key, or none for a public client), the code, `redirect_uri` and PKCE. It returns an
  RS256 `id_token` (`iss`, `sub`, `aud`, `exp`, `iat`, `auth_time`, `nonce`
  and the claims the scopes allow) and an opaque access token, stored hashed,
  valid for one hour.
- **Keys** (`private_key_jwt`, RFC 7523). The statement has the app's id as `iss` and `sub`,
  the issuer alone as `aud`, and an `exp` of at most 5 minutes ahead. `secret_hash` is
  empty for an app with keys, not NULL: an AuthWomp from before keys takes NULL for a public
  app. When such an AuthWomp gave the app a secret after a rollback, that secret counts, and
  not the keys.
- **Refresh** (`grant_type=refresh_token`) lets an app check that a person may
  still use it. It returns a new ID token, with current claims and the
  original `auth_time`, and a new access token. Of the public clients only [agents](#agents) get
  a refresh token, with rules of its own. That of a confidential client is stored hashed, lasts 30 days, and stays the same when
  used: replacing it on every use protects public clients (RFC 9700), but a
  confidential client already proves itself, and womps that
  keep tokens in a cookie would race with themselves.
- **Tokens for other womps.** A refresh request that names a `resource`, or a
  `client_credentials` request, gets a signed access token (RFC 9068) for that one
  womp, for 5 minutes. A connection's refresh token gets these and nothing else.
  AuthWomp keeps no record of it, and the womp checks it against
  the JWKS. Which womp is at which address, and which scopes an app may ask for, are
  set in `/admin`. What each scope means is in `core/destinations.ts`.
  `docs/authorization.md` in the repository root is the design.
  - These tokens do not work at `/userinfo`, `/apps` or `/email/:key`, which take only
    the opaque access token. An app's own token for AuthWomp itself, whose `resource` is the
    issuer, works only at `/people/:id/email/:key`.
  - `/authorize` keeps the person scopes that a sign-in asks for, also those the app may
    not have, so that a missing setting never stops people from signing in. `/token`
    refuses them until an admin allows them, which then needs no new sign-in. A
    connection keeps only what its page named, unless the app is part of WompLand.
  - ID tokens and these are signed with the same key. The `typ` header tells them
    apart, and `/end-session` accepts only an ID token as a hint.
- **Apps** (`GET /apps`, named by `wompland_apps_endpoint` in discovery) is not
  part of OpenID Connect. It accepts the access token and returns
  `{ apps: [{ name, url, logo? }] }`: the person's account page, then each app
  they may use that has an App URL, so that every womp can show the same menu.
- **Signing out** of AuthWomp, at `/logout` or `/end-session`, ends the codes and tokens
  that apps got from that session. A womp then hears no at its next check, seconds later.
  The person and `auth_time` tell which tokens those are, so other browsers stay signed
  in. The hint of `/end-session` names such a sign-in too, which counts when the app was
  opened with an earlier session. Connections continue.
- **End session** (`/end-session`, RP-Initiated Logout 1.0) signs a person
  out of AuthWomp for an app, and so out of every app. It takes `id_token_hint`, `client_id`,
  `post_logout_redirect_uri` and `state`. When the hint is an ID token
  AuthWomp signed for the person signed in here (expired is fine, since a
  session outlives the one-hour token) and for the client named, it signs
  them out at once. Otherwise it asks first, with a form the CSRF check
  covers, so a link on another site cannot sign people out. Instead of a
  second list of registered post-logout URIs, AuthWomp accepts any URI on the
  origin of one of the client's redirect URIs: womps are first-party and
  admin-registered, so the origin already says what belongs to the app. An
  agent gets no such redirect. A URI
  on any other origin gets an error page and no redirect.
- **Email templates** (`POST /email/:key`) is not part of OpenID Connect. It
  lets an app send an email an admin wrote in `/admin`, so that AuthWomp
  stays free of any one app's logic. See [Email templates](#email-templates).
- **Userinfo** (`GET` or `POST /userinfo`) accepts the access token as a
  Bearer token and returns the same scoped claims.
- **Claims**: `sub` is the user id, and the only claim apps should key on.
  `profile` adds `name`, `picture` and `profile`. `email` adds `email` and
  `email_verified: true` for the address `emailOf` picks: the person's
  primary email while one of their identities still has it verified,
  otherwise the first verified email of the most recently used identity
  that has one. `{{user.email}}` and the welcome page use the same function.
  Removing the identity that holds the primary email falls back on its own,
  because the choice is made each time.
  `groups` adds `groups`: the names of the groups the person is in, sorted,
  and `[]` when they are in none. Without the scope there is no `groups`
  claim. Like other claims it is in the ID token and `/userinfo`, and an app
  sees a change at the person's next sign-in or refresh.
- **Username**: `profile` also adds `preferred_username`. Every account
  picks a username before any app gets a code for it, so apps always see one. It is AuthWomp's own, never a GitHub or
  WordPress.com login, and no two people have the same one. Apps may put it in
  public URLs, so `parseUsername` allows 2 to 30 lowercase letters, digits and
  single hyphens, and refuses a few names that would pass for WompLand. People
  can change it, and anyone may then take the old one, so apps still key on
  `sub`. An app that redirects from old usernames keeps that history itself.
- **Display name**: `name` is set from the first sign-in (the service's name,
  then its username, then the part of a verified email before the @) and the
  person can change it on `/account`, in the Profile section with the username
  (read-only there, changed on `/account/username`, which warns that old
  URLs may break) and the primary email (a choice once there are two
  verified addresses, saved by `POST /account/primary-email`, which refuses
  an address the person has not verified). `parseDisplayName` trims it, makes each
  run of whitespace one space, and allows 1 to 80 characters with no control
  characters. Apps see a new name at the person's next sign-in, or when they next refresh.
- **Keys** are RS256 key pairs in SQLite. The first is created on first start. One
  signs at a time, and tokens name theirs by `kid`. `statusOfKeys` works out what
  each key is for from the time it starts to sign:
  - `next` is published for a day before it signs, so every womp knows it by then.
  - `active` signs.
  - `retiring` stays published for a day after, until its last token has expired.
  - `retired` is kept only to recognize old sign-out hints.

  A replaced key loses its private half at the next signature. AuthWomp
  checks at start and once a day whether the active key has signed for a year, and then
  rotates it (`rotateWhenDue`). An admin can rotate it sooner in `/admin`, or replace
  every key at once after a leak. `deploy/README.md`
  has the steps.

## Silent sign-in

A person signed in to AuthWomp is signed in to every womp without clicking
"Sign in", as with Google accounts and Gmail. Server-side womps send
`/authorize` with `prompt=none` (OpenID Connect Core 3.1.2.1) on a visit
without a session of their own. wompland.com is static, so it loads the same
request in a hidden iframe.

With `prompt=none`, `/authorize` never renders HTML, except for an [agent](#agents),
which always gets a page. An unknown client or a
`redirect_uri` that is not registered still gets the error page and no
redirect. Every other request gets a 302 to `redirect_uri` with `state` and
one of:

| Case                                                      | Answer                                     |
| --------------------------------------------------------- | ------------------------------------------ |
| Signed in, account finished, allowed to use the client    | `code`, issued exactly as without `prompt` |
| No session, or the session's account is blocked           | `error=login_required`                     |
| Signed in, but the account is missing a username or email | `error=interaction_required`               |
| Signed in, but not allowed to use the client              | `error=access_denied`, as without `prompt` |
| Asks for a connection, and is not part of WompLand        | `error=consent_required`                   |
| Any other request error, such as bad PKCE parameters      | the same error as without `prompt`         |
| `prompt` names `none` with another value                  | `error=invalid_request`                    |

A repeated `prompt` parameter is `invalid_request`, like any other repeated
parameter. `Sessions.current` never returns a blocked account, so a blocked
person is signed out everywhere even if a session survived the block.

The iframe works without relaxing any framing header. The 302 carries
`X-Frame-Options: DENY` and `frame-ancestors 'none'` like every response,
but Chromium checks them only on the document that ends up in the frame,
which is the client's page. wompland.com is same-site with auth.wompland.com, so the
`SameSite=Lax` session cookie is sent on the framed request. A page on
another site gets `login_required`, because the cookie is not sent. This was
checked in Chromium 151 with Playwright; every AuthWomp HTML page, `/login`
included, still refuses to load in a frame.

## Finishing an account

Apps put the username in public URLs and need a way to reach the person, so
an account needs a username and a verified email (the one the `email` claim
gives) before it continues to any app. Without a mailer AuthWomp cannot
verify an email, so then it needs only the username. `missingFromProfile`
in `core/profile.ts` says what is missing, and nothing else asks.

Every profile rule lives once in `core/profile.ts`, with the message it
gives: display names, usernames (length, characters, reserved names, and
whether someone else holds one), the primary email, and which email Womps
get. The welcome page, `/account`, `/account/username` and the username
check endpoint all use them, so they refuse the same values with the same
words. Form attributes such as `maxlength` come from the same constants.
`/account/username` and the welcome page save a username through one
function, `saveUsername`.

`continueAfterSignIn` sends a person whose account is missing something to
`/account/welcome?return_to=<where they were going>` instead. Every sign-in
that starts a session goes through it (email link, GitHub, WordPress.com,
passkey, and `/login` for someone already signed in), and so does
`/authorize`, so an existing account gets the page at its next sign-in and
no app ever gets a code for an incomplete account. `/account`, `/admin` and
sign-out are not gated, and the page has the usual header that links to
them.

The page shows what is missing, both at once when both are:

- **Name and username.** The name is filled in with the current one, and the
  username with the first free one made from the name or the part of the
  email before the @ (`usernameSuggestions`), or left empty. There is no
  skip: a username is required. Saving uses the same checks as `/account`. A wrong value shows the page again with
  the message and what was typed, and saves nothing. With JavaScript,
  `username-check.ts` asks `GET /account/username-check?username=` as the
  person types and when the field loses focus, shows what is wrong next to
  it, and keeps the button disabled until the username is free. The rules
  stay on the server. That endpoint answers only a signed-in session, with
  no CORS, and counts the person's own username as free.
  `/account/username` uses the same field and script.
- **Email.** The person types an address and gets a link through
  `sendEmailLink`, the same flow and limits as adding an address on
  `/account`: the link is bound to this browser and links the address to
  the signed-in account. The page says to check email and stays. The
  link's ticket returns to the welcome page with the same continuation, and
  makes the address the primary email.

After each save, and when the link is opened, the person comes back to the
page, which continues once nothing is missing. The continuation passes
`safeReturnTo`, and a continuation back to the page itself becomes
`/account`, so the page cannot loop and never sends anyone off AuthWomp.

## Email templates

An admin writes a template in `/admin`: a key, a plain-text subject and body
with `{{ field }}` placeholders, fixed recipients, whether it also goes to the
signed-in person, whether replies go to them, the apps that may send it, and
optionally a group to add the sender to after sending.
The fields a caller must send are the placeholders without a dot. They are
derived from the subject and body each time, never stored as a second list
that could drift. `{{user.name}}`, `{{user.email}}`, `{{user.username}}` and
`{{app.name}}` are built in: AuthWomp fills them from the access token's
person and app, and a caller cannot set them. `user.email` is the same
address the `email` claim gives.

An app calls `POST /email/:key` with the person's access token as a Bearer
token and a JSON object of field values (10 000 characters each at most). It
answers CORS requests and exposes `Retry-After` to them. It needs no cookie, so there is no CSRF check. The
checks run in this order, so that only an app allowed to send a template
learns its fields:

| Status | Body                                                                      | When                                                                                         |
| ------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 401    | `{"error":"invalid_token", "error_description"}`                          | The token is missing, expired, or the person may no longer use its app.                      |
| 503    | `{"error":"mail_unavailable"}`                                            | No mailer is configured.                                                                     |
| 404    | `{"error":"unknown_template","key"}`                                      | No template has this key.                                                                    |
| 403    | `{"error":"app_not_allowed"}`                                             | The token's app is not one the template allows.                                              |
| 404    | `{"error":"unknown_person"}`                                              | Only when an app names the person. See below.                                                |
| 422    | `{"error":"missing_user_field","field"}`                                  | The template needs a built-in the person lacks, such as `user.email` with no verified email. |
| 400    | `{"error":"invalid_fields","missing","unexpected","tooLong","notString"}` | The body does not fit the fields. A body that is not a JSON object has no fields.            |
| 429    | `{"error":"rate_limited","retryAfter"}` and `Retry-After`                 | Over 1 a minute or 5 an hour for this person and template.                                   |
| 502    | `{"error":"mail_failed"}`                                                 | The mailer failed. The send does not count toward the limits.                                |
| 202    | `{"sent":true}`                                                           | Sent.                                                                                        |

Only a send that answers 202 adds the sender to the template's group, if it
has one. Someone already in the group stays in it, so sending again is fine.
No other answer changes anyone's groups. Deleting the group clears the
template's setting (`ON DELETE SET NULL`), and the template keeps working
without it. With the `groups` scope, an app can then see that the person has
sent the template, for example to show that they have applied.

### Emailing someone who is away

An app that has something to say while the person is not there has no access token of
theirs. It calls `POST /people/:id/email/:key`, where `:id` is the person's `sub`, with its
own token for the scope `authwomp.people.email` (see `docs/authorization.md` in the
repository root). An admin decides twice: which apps have the scope, and which of them each
template allows. The app never learns the person's address.

The body, the answers and the limits are the same, and the two routes share one count for each
person and template. These things differ:

- 401 also means that an admin took the scope away, which stops tokens that still work.
- 403 also means that the template goes to a fixed address. To that inbox it would look as if the
  person had asked for the email, and the limits for each person would not protect it.
- 404 `unknown_person` means that nobody has this id, or that the person may not use the app,
  as when they are blocked. The answer does not say which.
- The template's group stays as it is. The person asked for nothing, so an app cannot use this
  to give them access.
- It takes no calls from pages on other origins, because only a womp's server has such a token.

### What is sent

Each recipient gets their own message, so no one sees another's address.
Values in the subject have line breaks turned into spaces. The HTML part is
the escaped text with line breaks as `<br>`. Deleting an app takes it off
every template's list.

## Browser side

- The session cookie holds a random id; the store keeps its hash, the user
  and an expiry (30 days). It is `HttpOnly`, `SameSite=Lax`, and `Secure`
  when the issuer is HTTPS.
- A request body can be up to 1 MB. AuthWomp answers a longer one with 413.
- Forms are protected by Hono's `csrf` middleware (Origin check).
- Hono's `secureHeaders` sets `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: same-origin` and a Content Security Policy: scripts,
  styles and fonts only from AuthWomp itself (fonts also as `data:` URLs),
  images also from any HTTPS origin for profile pictures, and
  `frame-ancestors 'none'`. The referrer policy is not `no-referrer`, because
  browsers then send `Origin: null` on form posts and the CSRF check refuses
  them. `Cross-Origin-Resource-Policy` is `same-site`, so that other womps can
  show AuthWomp's mark in their app menus. There is no `form-action`, because sign-in forms redirect on to
  GitHub, WordPress.com and client apps.
- `return_to` is only ever a path on AuthWomp, never another origin. That
  includes the welcome page's continuation.
- Upstream OAuth `state`, email link tokens and passkey challenges are
  one-time **tickets** in one store table: a hashed id, a kind, JSON data and
  an expiry. Email links expire after 15 minutes, the others after 10.
- An upstream OAuth ticket is bound to the browser that started the sign-in:
  starting it sets an `authwomp_oauth` cookie (random, `HttpOnly`,
  `SameSite=Lax`, `Path=/login`, `Secure` on HTTPS, as long-lived as the
  ticket) and the ticket keeps its hash. The callback refuses a ticket whose
  cookie this browser does not hold, before it redeems the code, and clears
  the cookie. Without this, someone could start a sign-in as themselves and
  have another browser finish it (login CSRF).
- An email link must still work when it is opened on another device, so it
  is bound more loosely. Asking for a link sets an `authwomp_email` cookie
  the same way, for 15 minutes. The page the link opens always names the
  address, and when this browser does not hold the cookie it says the link
  was requested from another browser or device and to continue only if the
  person asked for it. Continuing clears the cookie.
- Email links are limited to 1 per address a minute, 5 per address an hour
  and 20 per client address an hour, counted in the store's `email_sends`
  table. Past a limit nothing is sent, the reason is logged, and the page
  says the same as when a link was sent, so it does not reveal limits per
  address. A link the mailer could not send does not count, and its ticket
  is deleted, so the person can try again at once. The sign-in page answers
  502 and /account shows a warning.
- Upstream sign-ins send a PKCE (S256) challenge and keep the verifier in the
  ticket. GitHub checks it. WordPress.com's OAuth2 endpoints do not support
  PKCE, so its provider leaves it out.
- Pages are server-rendered with `hono/html` templates, which escape what
  they interpolate, and work without JavaScript,
  except passkeys, which need the WebAuthn browser API. The welcome page's
  username check only adds to a form that the server checks anyway. Node strips types but
  does not compile JSX, so `hono/jsx` would need a build step for the server.

## Configuration

| Variable                                         | Meaning                                                                                                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AUTHWOMP_ISSUER`                                | Public base URL, such as `https://auth.wompland.com`. Required.                                                                                                                                                          |
| `PORT`                                           | Default 8788.                                                                                                                                                                                                            |
| `AUTHWOMP_DB`                                    | Default `data/authwomp.db`.                                                                                                                                                                                              |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`       | Turns on GitHub sign-in.                                                                                                                                                                                                 |
| `WORDPRESS_CLIENT_ID`, `WORDPRESS_CLIENT_SECRET` | Turns on WordPress.com sign-in.                                                                                                                                                                                          |
| `AUTHWOMP_MAIL`                                  | `smtp`, `brevo` or `console`. Turns on email links. `console` logs them, for dev, and refuses to start unless the issuer's host is `localhost` or `127.0.0.1`. Without it, accounts need no verified email.              |
| `SMTP_URL`                                       | With `smtp`: `smtps://user:pass@host:465`.                                                                                                                                                                               |
| `BREVO_API_KEY`                                  | With `brevo`.                                                                                                                                                                                                            |
| `AUTHWOMP_MAIL_FROM`                             | Sender address, with `smtp` or `brevo`.                                                                                                                                                                                  |
| `AUTHWOMP_TRUST_PROXY`                           | `1` when AuthWomp runs behind a reverse proxy such as Caddy: the client address for email link limits is then the last `X-Forwarded-For` entry, the one the proxy added. Default `0`, which uses the connection address. |
| `AUTHWOMP_ALLOW_PRIVATE_NETWORKS`                | `1` lets apps be at private addresses, such as on a home network or Tailscale, so that AuthWomp can read their documents. Default `0`. Always on when the issuer is on localhost.                                        |

Passkeys are always on. A sign-in method whose settings are missing is left
off the login page.

Telemetry is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The
OpenTelemetry SDK then reads the standard `OTEL_*` variables itself, such as
`OTEL_EXPORTER_OTLP_HEADERS` for credentials.

## Telemetry

When it is on, AuthWomp sends traces, metrics and logs over OTLP, started and
named by `@wompland/telemetry`:

- A span for each request, named after the route that answered, such as
  `POST /login/email`. Its `url.full` keeps only the path, because query
  strings carry email-link tokens and authorization codes.
- A span for each outgoing fetch: GitHub, WordPress.com and Brevo.
- `http.server.request.duration` and active requests, by route.
- Counters: `authwomp.sign_ins` by method and result (`signIn`, `link`,
  `create`, `conflict`, `failed`), `authwomp.email_links` by result (`sent`,
  `limited`, `failed`), `authwomp.tokens` by result (`issued` with the
  client id, or `agent` for every agent, and the destination of a token for another womp, or the OAuth error
  code), `authwomp.silent_sign_ins` by client
  id and result (`code`, `login_required`, `interaction_required`,
  `access_denied`), and `authwomp.template_emails` by template key and result
  (`sent`, or the error code).
- Logs: startup, unexpected errors, failed sign-ins at GitHub or
  WordPress.com, and email links that were not sent. `log` takes out email
  addresses and URL query strings. The development mailer prints sign-in links
  with `console`, so they are never sent.

No attribute names a person. Logs stay in the container's output.
`createApp` takes the counters as `AuthMetrics`, so tests read them from an
in-memory meter. main.ts starts the SDK before it creates the app, because a
meter taken before the SDK starts never records. On SIGTERM, AuthWomp
gives open requests 3 seconds and pending telemetry 5, then closes its database
and exits, before Docker would kill it.

## Deploy

A `Dockerfile` builds a release tag into an image that runs `node
src/main.ts` with the built client assets, and keeps the database in a volume
at `/data`. GitHub Actions builds each release tag into
`ghcr.io/wompland/authwomp:<version>`, and `scripts/deploy-app` runs it on web01
as a Dockge stack behind Caddy at auth.wompland.com, with
`AUTHWOMP_TRUST_PROXY=1`. `deploy/README.md` covers the release flow and the
one-time server setup.
