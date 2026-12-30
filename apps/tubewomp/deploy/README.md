# Deploying TubeWomp

TubeWomp runs on web01 as a Dockge stack in `/opt/stacks/tubewomp`, behind
Caddy at https://tube.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/tubewomp:<version>`. Releases
reach the server the same way as AuthWomp's; see
`apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app tubewomp tubewomp-v1.2.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Make the image public.** After the first image is pushed, open the
   `tubewomp` package under the wompland organization's packages, choose
   **Package settings**, and change its visibility to public.

2. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/tubewomp/data
   cd /opt/stacks/tubewomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. TubeWomp refuses to start without its sign-in settings, so a lost `.env`
   cannot leave the admin open. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

3. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

4. **Deploy.** Run `scripts/deploy-app` with the release tag.

5. **Add TubeWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name TubeWomp and the address `https://tube.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what TubeWomp
   asks for. Check it and choose **Approve**. Nobody can sign in before that.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://tube.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

## Other womps

TubeWomp needs only AuthWomp. RiverWomp can offer people the OPML lists they publish in
TubeWomp.

`RIVERWOMP_URL` in `.env` is optional. With it, TubeWomp asks RiverWomp each day which feeds in
published lists are broken, and looks for those sites' feeds again.

## With another sign-in server

TubeWomp can use any OpenID Connect server that you already run in place of AuthWomp. Register TubeWomp
there with the redirect URIs `<APP_URL>/auth/callback` and `<APP_URL>/auth/signed-out`. Then set
`OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` in `.env`, and skip the step that adds
TubeWomp to AuthWomp. What the server must support is in the
[README of the sign-in client](../../../packages/oidc-client/README.md#with-another-sign-in-server).

**That server decides who gets in.** TubeWomp lets in everyone it signs in. With a public server, that
is everybody who has an account there.

Each account has its own pipes. Changing to another server later gives everyone a new account.

## Backups

`data/tubewomp.db` holds every pipe, run and published result. web01's daily
DigitalOcean backups include it.

`data/tubewomp.db.sign-in.json` holds TubeWomp's key and session secret, so treat a copy
of it like a password. Without it everyone signs in again, and an admin approves a new
key.

## When TubeWomp asks for something new

If TubeWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://tube.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open TubeWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).

## TubeWomp's key

TubeWomp proves to AuthWomp who it is with its own key, once that is approved in `/admin`. Before
that it uses the client id and secret in `.env`. Approving the key ends the secret, so then
take `OIDC_CLIENT_SECRET` out of `.env`. Leave `OIDC_CLIENT_ID` and `SESSION_SECRET` there.

After any change to `.env`, run `docker compose up -d` in `/opt/stacks/tubewomp`. A plain
`docker compose restart` goes on with the old settings.

A version of TubeWomp from before it had a key needs a secret again. Before going back to one, open
TubeWomp in `/admin` and choose **Use a secret instead**. That version needs all of
`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` in `.env`.

To change the key:

1. Make the next one, and restart TubeWomp:

   ```sh
   cd /opt/stacks/tubewomp
   docker compose exec tubewomp node /repo/packages/oidc-client/src/change-key.ts \
     add /data/tubewomp.db.sign-in.json
   docker compose restart
   ```

2. Open TubeWomp in `/admin` and approve the new key.
3. Run the same commands with `keep-newest` in place of `add`.
4. Open TubeWomp in `/admin` and take the old key away.

When someone else may have `data/tubewomp.db.sign-in.json`, such as through a backup:

1. Delete it and restart TubeWomp, which makes a new key and session secret. Everyone signs in
   again:

   ```sh
   cd /opt/stacks/tubewomp
   docker compose exec tubewomp rm /data/tubewomp.db.sign-in.json
   docker compose restart
   ```

2. Open TubeWomp in `/admin` at once, approve the new key and take the old key away. Until
   then the old key works.
3. If they may have `.env` too, put a new `SESSION_SECRET` in it.
