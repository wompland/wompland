# @wompland/oidc-client

Signs people in to a womp with AuthWomp, the WompLand OpenID Connect
provider. It uses the authorization code flow with PKCE, `state` and `nonce`,
verifies the ID token against the provider's keys, and keeps who signed in in
a sealed (encrypted and signed) session cookie for seven days. The womp needs
no session table.

AuthWomp decides who may use the womp, from the groups an admin chose for it.
Every 15 minutes, the next request asks AuthWomp again with a refresh token,
which also brings a changed name or picture. When AuthWomp says no, the
session ends. When AuthWomp cannot be reached, the session lasts until an hour
after the last check. The answers are kept in memory, so
each session is checked again after a restart.

```ts
import { loadOidcConfig, OidcClient } from '@wompland/oidc-client';
import type { OidcEnv } from '@wompland/oidc-client';

const config = loadOidcConfig(process.env); // undefined when sign-in is off
const app = new Hono<OidcEnv>();
if (config !== undefined) {
  const signIn = new OidcClient({ config, cookiePrefix: 'mywomp' });
  app.route('/', signIn.routes);
  app.use('*', signIn.requireUser); // every route after this sees c.var.user
}
```

`routes` serves:

| Route                  | What it does                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /auth/login`      | Starts a sign-in. `return_to` is a path on the womp to go to afterwards.                                           |
| `GET /auth/callback`   | Finishes it. Register `<APP_URL>/auth/callback` as the client's redirect URI in AuthWomp.                          |
| `POST /auth/logout`    | Signs the person out of the womp and of AuthWomp, then shows `/auth/signed-out`.                                   |
| `GET /auth/signed-out` | Says the person has signed out, with a link to sign in again. Open to anyone.                                      |
| `GET /auth/apps`       | `{ apps: [{ name, url, logo? }] }`: the womps the person may use, for a menu. The first is their AuthWomp account. |
| `GET /auth/me`         | The signed-in user as JSON: `sub`, and `name`, `email` and `picture` when AuthWomp gives them.                     |

`requireUser` sends a page request with no session to sign in, answers other
requests 401. Someone who may not use the womp gets a "No access" page when
they come back from AuthWomp. Key anything you store on `sub`.

`await signIn.signedIn(c)` tells whether a request comes from someone signed
in, without sending them to sign in or setting `c.var.user`. Use it to show a
public page, such as a homepage, to people who are not signed in.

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
  `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`, and no
  `Sec-Purpose` (a prefetch). Crawlers, link unfurlers, health checks and
  `curl` send no such headers, so they always get the page with a 200.
  Requests from scripts, images and style sheets have another
  `Sec-Fetch-Dest`.
- `routes` tries it as middleware for every route registered after it, except
  `/auth/*`. Routes registered before `routes`, such as published pages, feeds
  and APIs, never see it, unless they put `signIn.silentSignIn` in front:

  ```ts
  app.get('/p/:slug', signIn.silentSignIn, publishedPage); // a public page that shows who is signed in
  ```

  The middleware follows the same rules and does nothing when the womp was
  made without `silentSignIn: true`.

- Before going, the womp sets the `<prefix>_stay_signed_out` cookie for five
  minutes, which stops another attempt. A browser that drops cookies comes
  back to a "Sign-in expired" page instead of looping.
- Signing out sets the same cookie until the browser closes, so the womp
  does not sign the person straight back in, even if AuthWomp kept its own
  session. Any sign-in clears it, so signing out and back in works.

AuthWomp must support `prompt=none`. One that ignores it shows its sign-in
page to every visitor.

## Asking another womp

Every womp gets the same `sub` for a person, so one womp can ask another for
that person's things. The asking womp sends `await signIn.accessToken(c)` as a
bearer token, from its server. The womp that answers calls
`await signIn.bearerSubject(c)`, which asks AuthWomp whose token it is. It
gives `undefined` for a missing or bad token, and throws when AuthWomp cannot
be reached. Never send an access token to anything but a WompLand womp.

## Configuration

Register the womp in AuthWomp's `/admin` as a confidential client and choose
who may use it (a new app is open only to admins), then set:

| Variable             | Meaning                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `OIDC_ISSUER`        | AuthWomp's URL, such as `https://auth.wompland.com`.                                                   |
| `OIDC_CLIENT_ID`     | The client id AuthWomp gave the womp.                                                                  |
| `OIDC_CLIENT_SECRET` | Its client secret.                                                                                     |
| `APP_URL`            | The womp's public URL, such as `https://tube.wompland.com`.                                            |
| `SESSION_SECRET`     | At least 32 random characters, such as from `openssl rand -base64 32`. Changing it signs everyone out. |

Sign-in is off when none of these are set, and the womp refuses to start when
only some are.
