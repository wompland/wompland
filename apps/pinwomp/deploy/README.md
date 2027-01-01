# Deploying PinWomp

PinWomp runs on web01 as a Dockge stack in `/opt/stacks/pinwomp`, behind Caddy at
https://pin.wompland.com. Each release has its own image, built by GitHub Actions and
pushed to `ghcr.io/wompland/pinwomp:<version>`. Releases reach the server the same way
as AuthWomp's; see `apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app pinwomp pinwomp-v0.1.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Deploy an AuthWomp that knows PinWomp's scopes.** An older one does not know
   `pinwomp.pins.read` and `pinwomp.pins.write`.

2. **Point the domain at web01.** Add a DNS record for `pin.wompland.com`.

3. **Make the image public.** After the first image is pushed, open the `pinwomp` package
   under the wompland organization's packages, choose **Package settings**, and change its
   visibility to public.

4. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/pinwomp/data
   cd /opt/stacks/pinwomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename `env.example` to
   `.env`, fill it in and run `chmod 600 .env`. PinWomp refuses to start without its sign-in
   settings, so a lost `.env` cannot show everyone's pins. The `telemetry` network must exist
   already; AuthWomp's setup creates it.

5. **Add the Caddy block.** Add `Caddyfile` from this folder to `/etc/caddy/Caddyfile`, then
   back it up, validate and reload as AuthWomp's README shows.

6. **Deploy.** Run `scripts/deploy-app` with the release tag.

7. **Add PinWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an app**. Type
   the name PinWomp and the address `https://pin.wompland.com`, and choose who may use it: a new
   app is open only to admins. AuthWomp then shows what PinWomp asks for. Check it and choose
   **Approve**. Nobody can sign in before that.

## Moving from PinSquirrel

Export your pins in PinSquirrel as Pinboard JSON, and import that file on PinWomp's **Tools**
page. PinSquirrel leaves private pins out of its export, so save those again by hand. It also
puts spaces between tags, so a tag such as `web dev` arrives as `web` and `dev`.

## With another sign-in server

PinWomp can use any OpenID Connect server in place of AuthWomp. Register it there with the
redirect URIs `<APP_URL>/auth/callback` and `<APP_URL>/auth/signed-out`. Then set `OIDC_ISSUER`,
`OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` in `.env`, and skip the step that adds PinWomp to
AuthWomp. **That server decides who gets in.** Agents cannot connect then, because `/mcp` needs
AuthWomp.

## Backups

`data/pinwomp.db` holds everyone's pins, private ones included. web01's daily DigitalOcean
backups include it.

`data/pinwomp.db.sign-in.json` holds PinWomp's key and session secret, so treat a copy of it like
a password. Without it everyone signs in again, and an admin approves a new key. To change the
key, do as [OpmlWomp's README](../../opmlwomp/deploy/README.md#opmlwomps-key) says, with
`pinwomp` in place of `opmlwomp`.
