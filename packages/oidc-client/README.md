# @wompland/oidc-client

Signs people in to a womp with AuthWomp, the WompLand OpenID Connect
provider. It uses the authorization code flow with PKCE, `state` and `nonce`,
verifies the ID token against the provider's keys, and keeps who signed in in
a sealed (encrypted and signed) session cookie for seven days, with the ID
token, which it sends to AuthWomp as `id_token_hint` when the person signs out. The womp needs
no session table.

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

| Route                  | What it does                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /auth/login`      | Starts a sign-in. `return_to` is a path on the womp to go to afterwards.                       |
| `GET /auth/callback`   | Finishes it. Register `<APP_URL>/auth/callback` as the client's redirect URI in AuthWomp.      |
| `POST /auth/logout`    | Signs the person out of the womp and of AuthWomp, then shows `/auth/signed-out`.               |
| `GET /auth/signed-out` | Says the person has signed out, with a link to sign in again. Open to anyone.                  |
| `GET /auth/me`         | The signed-in user as JSON: `sub`, and `name`, `email` and `picture` when AuthWomp gives them. |

`requireUser` sends a page request with no session to sign in, answers other
requests 401, and answers 403 to an account that is not allowed, naming its
account id so the owner can add it. Key anything you store on `sub`.

## Configuration

Register the womp in AuthWomp's `/admin` as a confidential client, then set:

| Variable             | Meaning                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `OIDC_ISSUER`        | AuthWomp's URL, such as `https://auth.wompland.com`.                                                   |
| `OIDC_CLIENT_ID`     | The client id AuthWomp gave the womp.                                                                  |
| `OIDC_CLIENT_SECRET` | Its client secret.                                                                                     |
| `OIDC_ALLOWED_USERS` | Account ids (`sub`) that may use the womp, separated by commas or spaces, or `*` for every account.    |
| `APP_URL`            | The womp's public URL, such as `https://tube.wompland.com`.                                            |
| `SESSION_SECRET`     | At least 32 random characters, such as from `openssl rand -base64 32`. Changing it signs everyone out. |

Sign-in is off when none of these are set, and the womp refuses to start when
only some are.
