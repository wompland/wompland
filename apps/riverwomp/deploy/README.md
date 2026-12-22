# Deploying RiverWomp

RiverWomp runs on web01 as a Dockge stack in `/opt/stacks/riverwomp`, behind
Caddy at https://river.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/riverwomp:<version>`. Releases
reach the server the same way as AuthWomp's; see
`apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app riverwomp riverwomp-v0.1.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Point the domain at web01.** Add a DNS record for `river.wompland.com`.

2. **Make the image public.** After the first image is pushed, open the
   `riverwomp` package under the wompland organization's packages, choose
   **Package settings**, and change its visibility to public.

3. **Register RiverWomp in AuthWomp.** At https://auth.wompland.com/admin, add
   a confidential client named RiverWomp with the redirect URI
   `https://river.wompland.com/auth/callback`. Choose who may use it: a new app
   is open only to admins. To put it in the app menu, set the App URL to
   `https://river.wompland.com/` and the Logo URL to
   `https://river.wompland.com/favicon.svg`. Keep the client id and secret for
   the next step.

4. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/riverwomp/data
   cd /opt/stacks/riverwomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. RiverWomp
   refuses to start without its sign-in settings, so a lost `.env` cannot let
   just anyone change rivers. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

5. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

6. **Deploy.** Run `scripts/deploy-app` with the release tag.

## Other womps

RiverWomp needs only AuthWomp. Without other womps, people type the address of any
OPML list. It can also use these, when their addresses are in `.env`:

| Setting        | Womp     | What it adds                                                           |
| -------------- | -------- | ---------------------------------------------------------------------- |
| `OPMLWOMP_URL` | OpmlWomp | The Add river page offers the lists that the person has in OpmlWomp    |
| `TUBEWOMP_URL` | TubeWomp | The Add river page offers the OPML lists that they publish in TubeWomp |

An admin of AuthWomp also has to allow it: in `/admin`, that womp needs its API set, and
RiverWomp needs its scope. Until then the page says that it could not reach the womp.

## Backups

`data/riverwomp.db` holds everyone's rivers and usernames, and the posts read
from their feeds. web01's daily DigitalOcean backups include it.
