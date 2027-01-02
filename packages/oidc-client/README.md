# @wompland/oidc-client

Signs people in to a womp with AuthWomp, the WompLand OpenID Connect provider, or with
[another sign-in server](#with-another-sign-in-server). It uses the authorization code
flow with PKCE, `state` and `nonce`, verifies the ID token against the provider's keys,
and keeps who signed in in a sealed (encrypted and signed) session cookie for seven days.
The womp needs no session table.

AuthWomp decides who may use the womp, from the groups an admin chose for it.
A request that comes more than 5 seconds after the last answer asks AuthWomp again with a
refresh token, which also brings a changed name or picture. When AuthWomp says no, the
session ends. It says no once the person signs out of AuthWomp or of any womp in that browser. When AuthWomp cannot be reached, the session lasts until an hour
after the last check. The answers are kept in memory, so
each session is checked again after a restart.

```ts
import {
  loadOidcConfig,
  OidcClient,
  withOwnSecrets,
} from '@wompland/oidc-client';
import type { OidcEnv } from '@wompland/oidc-client';

const settings = loadOidcConfig(process.env); // undefined when sign-in is off
const app = new Hono<OidcEnv>();
if (settings !== undefined) {
  const config = withOwnSecrets(settings, 'data/mywomp.sign-in.json');
  const signIn = new OidcClient({ config, cookiePrefix: 'mywomp' });
  app.route('/', signIn.routes);
  app.use('*', signIn.requireUser); // every route after this sees c.var.user
}
```

`routes` serves:

| Route                   | What it does                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /auth/login`       | Starts a sign-in. `return_to` is a path on the womp to go to afterwards.                                           |
| `GET /auth/connect`     | Asks the person signed in for a connection. Only with `keepConnection`. See below.                                 |
| `GET /auth/callback`    | Finishes it. Register `<APP_URL>/auth/callback` as the client's redirect URI in AuthWomp.                          |
| `POST /auth/logout`     | Signs the person out of AuthWomp and every womp, then shows `/auth/signed-out`.                                    |
| `GET /auth/signed-out`  | Says the person has signed out, with a link to sign in again. Open to anyone.                                      |
| `GET /auth/apps`        | `{ apps: [{ name, url, logo? }] }`: the womps the person may use, for a menu. The first is their AuthWomp account. |
| `GET /auth/client.json` | What the womp says about itself, for an admin of AuthWomp to approve. See below.                                   |
| `GET /auth/me`          | The signed-in user as JSON: `sub`, and `name`, `email` and `picture` when AuthWomp gives them.                     |

`requireUser` sends a page request with no session to sign in, answers other
requests 401. Someone who may not use the womp gets a "No access" page when
they come back from AuthWomp. Key anything you store on `sub`.

`await signIn.signedIn(c)` tells whether a request comes from someone signed
in, without sending them to sign in or setting `c.var.user`. Use it to show a
public page, such as a homepage, to people who are not signed in.

## What the womp says about itself

An admin of AuthWomp can add a womp by its address, and approve what it asks for.
AuthWomp then reads it from `/auth/client.json`. `docs/app-registration.md` in the
repository root is the design. The womp publishes it when its options say what it is:

```ts
const signIn = new OidcClient({
  config,
  cookiePrefix: 'mywomp',
  app: { name: 'MyWomp', logoPath: '/favicon.svg', api: 'mywomp' },
  wompScopes: ['opmlwomp.titles.read'],
  appScopes: ['opmlwomp.shared-lists.read'],
});
```

| Option             | Says                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `app.name`         | The womp's name                                                                          |
| `app.logoPath`     | The path of a square image for the app menu. Optional                                    |
| `app.api`          | The API it offers other womps. Leave it out when it offers none                          |
| `wompScopes`       | What it asks to do at other womps for a person                                           |
| `appScopes`        | What it asks to do at other womps as itself                                              |
| `connectionScopes` | What it asks to do at other womps for a person who connects it, also while they are away |

The rest comes from the configuration. The document is public and holds no secret.
Without `app` there is no document, and an admin types these things into `/admin`.

The code cannot use what the options do not declare. Calling another womp with another
scope throws, and so does protecting a route of a womp that has `app` with a scope of
another API. Name only scopes of womps whose addresses are in the settings, so that the womp
does not ask for one that is not there.

## Silent sign-in

With `silentSignIn: true`, someone already signed in to AuthWomp is signed in
to the womp when they open it, with no "Sign in" click, as with a Google
account and Gmail. A page load with no session goes to AuthWomp once with
`prompt=none` and comes back to the same page. AuthWomp answers with a code,
and the person is signed in, or with an error such as `login_required`, and
the page loads signed out, with no error page.

```ts
const signIn = new OidcClient({
  config,
  cookiePrefix: 'mywomp',
  silentSignIn: true,
});
app.get('/feed.xml', publicFeed); // registered first, so never redirected
app.route('/', signIn.routes); // tries silent sign-in for what is left
```

The rules:

- Only a browser loading a page is redirected: a `GET` with
  `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`. Crawlers, link
  unfurlers, health checks and `curl` send no such headers, so they always get
  the page with a 200. Requests from scripts, images and style sheets have another
  `Sec-Fetch-Dest`.
- A browser that preloads a page (`Sec-Purpose`) with no session gets a 503, which
  makes it load the page when the person opens it. Otherwise it would show them the
  page signed out, as it was before anyone asked AuthWomp.
- `routes` tries it as middleware for every route registered after it, except
  `/auth/*`. Routes registered before `routes`, such as published pages, feeds
  and APIs, never see it, unless they put `signIn.silentSignIn` in front:

  ```ts
  app.get('/p/:slug', signIn.silentSignIn, publishedPage); // a public page that shows who is signed in
  ```

  The middleware follows the same rules and does nothing when the womp was
  made without `silentSignIn: true`.

- When AuthWomp answers that nobody is signed in, that counts for the one page load
  that the person goes back to. The next one asks again, so someone who signs in at
  AuthWomp is signed in at the womp too.
- When AuthWomp leaves the browser without an answer three times within a minute of each
  other, the page loads signed out. So the womp still works when AuthWomp does not, and a
  second click does no harm. The `<prefix>_stay_signed_out` cookie counts. A browser
  that drops cookies comes back to a "Sign-in expired" page instead of looping.
- Signing out ends AuthWomp's session, so the womp does not sign the person
  straight back in. When AuthWomp cannot be reached to do that, the womp sets the
  same cookie until the browser closes. Any sign-in clears it.

AuthWomp must support `prompt=none`. One that ignores it shows its sign-in
page to every visitor.

## Calling another womp

Womps call each other with tokens that AuthWomp makes for one womp, one app and a
few scopes. `docs/authorization.md` in the repository root is the design. An admin
sets in AuthWomp's `/admin` which womp is at which address, and which scopes each app
may ask for.

A womp that calls for people names the scopes it needs when it is created:

```ts
const signIn = new OidcClient({
  config,
  cookiePrefix: 'mywomp',
  wompScopes: ['opmlwomp.titles.read'],
});
const opmlWomp = signIn.destination(process.env.OPMLWOMP_URL); // an origin, from settings

app.get('/lists', async (c) => {
  const grant = await signIn.signInGrant(c); // undefined when nobody is signed in
  if (grant === undefined) return c.text('Sign in first', 401);
  const readTitles = opmlWomp.forPerson(grant, 'opmlwomp.titles.read');
  const response = await readTitles('/shared/opml-lists', {
    signal: AbortSignal.timeout(5_000),
  });
  return c.json(await response.json());
});
```

- `opmlWomp.asApp(scope)` calls as the womp itself, for the scopes in `appScopes`.
- It takes a path, never a full address, and never follows a redirect.
- Tokens are kept in memory until 30 seconds before they expire. After a 401 it gets a
  new one and tries once more.
- It throws `TokenRefusedError` when AuthWomp refuses a token. The code `invalid_grant`
  means the person has to sign in again. `invalid_scope` means that AuthWomp's `/admin`
  does not allow the scope yet. Any other code means that `/admin` does not allow the call.
- When `wompScopes` changes, someone who signed in before is signed in again at their
  next page load, usually without a click. That happens once, also when AuthWomp does
  not grant the scopes.

### While the person is away

A sign-in ends. A womp that has to work without a visit asks the person for a **connection**,
which lasts until someone ends it:

```ts
const signIn = new OidcClient({
  config,
  cookiePrefix: 'mywomp',
  connectionScopes: ['opmlwomp.lists.read'],
  keepConnection: ({ sub, refreshToken, scopes }) =>
    store.keep(sub, { refreshToken, scopes }),
});
```

- When a page needs a connection and there is none, or it was refused, answer with
  `await signIn.connectSilently(c)` behind `requireUser`. The browser goes to AuthWomp and back, and
  the person sees nothing. It gives undefined when that was tried in the last minute, so that the
  page says what is wrong and never goes round for ever.
- That works for a womp that an admin has made **Part of WompLand**. For any other, or when the
  person has to sign in to AuthWomp again, they come back with the reason `needs-person`. Then link
  to `/auth/connect?return_to=/settings`. AuthWomp shows what the womp asks for, and the person
  agrees or not. A sign-in does not ask for these scopes.
- `keepConnection` stores the connection in place of the person's earlier one. It is called only
  when the person signed in to AuthWomp is the one signed in to the womp. The womp sends that
  person's id as `login_hint`, and AuthWomp makes no connection for anyone else. `scopes` has only what an admin
  allows, so it can lack some.
- Otherwise the person comes back to the same page with a reason. `connectProblemOf(c)` gives it:
  `cancelled`, `not-allowed` (an admin of AuthWomp has not approved the womp's connections or any
  of the scopes, or that AuthWomp does not know them), `other-person`, `needs-person` or `failed`.
- `{ refreshToken }` is the grant for `forPerson`. A `TokenRefusedError` with the code
  `invalid_grant` means that the womp needs a new connection.

With a sign-in server that is not AuthWomp, womps cannot call each other. `signInGrant` then gives
nothing, a call throws `NoWompTokensError`, and `/auth/connect` comes back with `not-allowed`.
`signIn.connectsWomps` says so, to leave what needs other womps out of a page. It is true until the
server has first answered.

## Taking calls from other womps

```ts
app.get(
  '/shared/opml-lists',
  signIn.requirePersonToken('opmlwomp.titles.read'),
  (c) => {
    const { sub, clientId } = c.var.caller; // the person, and the womp that calls for them
    return c.json(listsOf(sub));
  },
);
```

`requireAppToken(scope)` is for womps that call as themselves, and gives only `clientId`.
Register these routes before `requireUser`, which wants a person's session. The route
still has to check that the item belongs to the person, or is shared with the app.

| Answer | When                                                                    |
| ------ | ----------------------------------------------------------------------- |
| 401    | The token is missing, expired, for another womp, or not good            |
| 403    | The token is good, but without the scope, or of the wrong kind          |
| 503    | AuthWomp's keys are needed and it has not been reached for over an hour |

Tokens are checked here, against AuthWomp's published keys. The keys are fetched every
10 minutes, and when a token names a new one. A short AuthWomp outage stops nothing.

## Offering an MCP server

An agent, such as Claude, can use a womp for a person through the womp's own MCP server at `/mcp`.
`docs/agents.md` in the repository root is the design.

```ts
const signIn = new OidcClient({
  config,
  cookiePrefix: 'mywomp',
  app: { name: 'MyWomp', api: 'mywomp' },
  agentScopes: ['mywomp.things.read', 'mywomp.things.write'],
});
app.route('/', signIn.routes);
app.all('/mcp', signIn.requireAgentToken(), (c) => {
  const { sub, clientId, scopes } = c.var.caller; // the person, the agent, and what they agreed to
  return answerMcp(c.req.raw, toolsFor(sub, scopes));
});
```

- With `agentScopes`, `routes` also serves `/.well-known/oauth-protected-resource`, where an agent
  finds AuthWomp.
- `requireAgentToken` lets an agent through that has at least one of `agentScopes`. Offer only the
  tools that `scopes` allows.
- Register `/mcp` before `requireUser`, which wants a person's session.
- A person connects an agent with only the address of `/mcp`. AuthWomp asks them about each of
  these scopes that the agent asks for.

## With another sign-in server

The womp can sign people in with any OpenID Connect server. Register the womp there, as a web
application with a secret:

| Setting on the server          | Value                             |
| ------------------------------ | --------------------------------- |
| Redirect URI                   | `<APP_URL>/auth/callback`         |
| Redirect URI after signing out | `<APP_URL>/auth/signed-out`       |
| Grant types                    | Authorization code, refresh token |
| How the womp proves who it is  | `client_secret_basic`             |

Then set `OIDC_ISSUER` to the server's address, and `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to
what it gave you.

**That server decides who gets in.** A womp lets in everyone the server signs in, and has no list
of its own. With a public server, that is everybody who has an account there. Limit it on the
server.

The server must have:

- a discovery document at `/.well-known/openid-configuration`
- the authorization code flow with PKCE (`S256`)
- ID tokens signed with RS256. They may leave out the key id when the server has one signing key
- tokens that fit in a cookie: about 4 KB for the ID token and the refresh token together

These make it better:

| The server                           | What the womp does                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Gives refresh tokens                 | Someone stays signed in for 7 days, or until the server says no                                                |
| Gives them only for `offline_access` | Asks for it, when `scopes_supported` lists it, and for the person's consent when the server gives none without |
| Gives none                           | Signs the person in again after 15 minutes, without a click if the server knows them                           |
| Replaces a refresh token on each use | Keeps the sessions in `<file>.sessions`, beside its own secrets, so that they outlast a restart                |
| Has `prompt=none`                    | Signs people in silently, if the womp does that                                                                |
| Gives a name only at `/userinfo`     | Asks there once, at sign-in                                                                                    |

A username comes from `preferred_username`, in lower case. One with other characters than letters,
digits, `.`, `_` and `-`, such as an email address, is not used, and public addresses then have the
account id. Someone's new name or username arrives when the server sends a new ID token, or at
their next sign-in.

Calls between womps, connections and the menu of apps need AuthWomp. The womp sees that from
`scopes_supported`: it asks only for the womp scopes listed there.

## Configuration

A womp needs only two addresses. Set them, start the womp, and then add it by its address in
AuthWomp's `/admin`, where you also choose who may use it and approve what it asks for:

| Variable             | Meaning                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER`        | AuthWomp's URL, such as `https://auth.wompland.com`, or that of another sign-in server.                                    |
| `APP_URL`            | The womp's public URL, such as `https://tube.wompland.com`. Tokens from other womps must name it.                          |
| `OIDC_CLIENT_ID`     | Only for a womp that was given a client id. Default: the address of its document.                                          |
| `OIDC_CLIENT_SECRET` | Only for a womp that was given a secret. A sign-in server that is not AuthWomp always gives one.                           |
| `SESSION_SECRET`     | Only to use one of your own: at least 32 random characters. Without it the womp makes one. Changing it signs everyone out. |

Sign-in is off when none of these are set, and the womp refuses to start when
only some of what it needs is.

## The womp's own key

`withOwnSecrets` makes a key and a session secret at the first start, and keeps them in the
file it is given. Only the womp's user can read that file. Keep it with the womp's data: when
it is lost, everyone signs in again and an admin has to approve a new key.

The womp publishes the public half of its key in its document. With it, the womp proves to
AuthWomp who it is (`private_key_jwt`, RFC 7523), once an admin approved the key. A womp that
has a secret too uses that until AuthWomp no longer takes it, and then goes over to the key
without a restart. While AuthWomp takes neither, nobody new can sign in, and people who are
signed in stay so for up to an hour.

### Changing the key

1. Run `node packages/oidc-client/src/change-key.ts add <file>` as the womp's user, and restart
   the womp. It publishes the next key beside the old one, and goes on using the old one.
2. Approve the next key in AuthWomp.
3. Run it again with `keep-newest` in place of `add`, and restart the womp.
4. Take the old key away in AuthWomp.

When someone else may have the file, don't use the command, because it keeps the session
secret. With that, they could sign in as anyone. Do this instead:

1. Delete the file and restart the womp. It makes a new key and a new session secret, and
   everyone signs in again.
2. In AuthWomp, approve the new key and take the old one away. Until then the old key works.

A `SESSION_SECRET` in the settings is not in the file. Replace it too when someone else may
have the settings.

## In the tests of a womp

`headerSignIn` stands in for `OidcClient`, so the tests need no AuthWomp. It believes the headers of
a request:

```ts
import { headerSignIn } from '@wompland/oidc-client/testing';

const app = createApp({ signIn: headerSignIn });
await app.request('/', { headers: { 'x-person': '1 ada' } });
await app.request('/api/lists', {
  headers: { authorization: 'Bearer opmlwomp.lists.read for 1 from riverwomp' },
});
```

Its comment lists everything a request can say. Use it only in tests: anyone could name themselves.
