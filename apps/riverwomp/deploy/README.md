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

3. **Create the stack.**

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

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

6. **Add RiverWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name RiverWomp and the address `https://river.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what RiverWomp
   asks for. Check it and choose **Approve**. Nobody can sign in before that. Its lists
   from OpmlWomp and TubeWomp can be approved only once those are approved themselves.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://river.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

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

`data/riverwomp.db.sign-in.json` holds RiverWomp's key and session secret, so treat a
copy of it like a password. Without it everyone signs in again, and an admin approves a
new key.

## When RiverWomp asks for something new

If RiverWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://river.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open RiverWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).

## RiverWomp's key

RiverWomp proves to AuthWomp who it is with its own key, once that is approved in `/admin`. Before
that it uses the client id and secret in `.env`. Approving the key ends the secret, so then
take `OIDC_CLIENT_SECRET` out of `.env`. Leave `OIDC_CLIENT_ID` and `SESSION_SECRET` there.

After any change to `.env`, run `docker compose up -d` in `/opt/stacks/riverwomp`. A plain
`docker compose restart` goes on with the old settings.

A version of RiverWomp from before it had a key needs a secret again. Before going back to one, open
RiverWomp in `/admin` and choose **Use a secret instead**. That version needs all of
`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` in `.env`.

To change the key:

1. Make the next one, and restart RiverWomp:

   ```sh
   cd /opt/stacks/riverwomp
   docker compose exec riverwomp node /repo/packages/oidc-client/src/change-key.ts \
     add /data/riverwomp.db.sign-in.json
   docker compose restart
   ```

2. Open RiverWomp in `/admin` and approve the new key.
3. Run the same commands with `keep-newest` in place of `add`.
4. Open RiverWomp in `/admin` and take the old key away.

When someone else may have `data/riverwomp.db.sign-in.json`, such as through a backup:

1. Delete it and restart RiverWomp, which makes a new key and session secret. Everyone signs in
   again:

   ```sh
   cd /opt/stacks/riverwomp
   docker compose exec riverwomp rm /data/riverwomp.db.sign-in.json
   docker compose restart
   ```

2. Open RiverWomp in `/admin` at once, approve the new key and take the old key away. Until
   then the old key works.
3. If they may have `.env` too, put a new `SESSION_SECRET` in it.
