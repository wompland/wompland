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

3. **Add RiverWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an app**.
   Type the name RiverWomp and the address `https://river.wompland.com`, and choose who may
   use it: a new app is open only to admins. Keep the client id and secret for the next
   step.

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

6. **Deploy, then approve.** Run `scripts/deploy-app` with the release tag. Then open
   RiverWomp in `/admin`, check what it asks for and choose **Approve**. Nobody can sign in
   before that. Its lists from OpmlWomp and TubeWomp
   can be approved only once those are approved themselves.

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

## When RiverWomp asks for something new

If RiverWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://river.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open RiverWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).
