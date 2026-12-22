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

2. **Register TubeWomp in AuthWomp.** At https://auth.wompland.com/admin, add
   a confidential client named TubeWomp with the redirect URI
   `https://tube.wompland.com/auth/callback`. Choose who may use it: a new app
   is open only to admins. To put it in the app menu, set the App URL to
   `https://tube.wompland.com/` and the Logo URL to
   `https://tube.wompland.com/favicon.svg`. Keep the client id and secret for
   the next step.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/tubewomp/data
   cd /opt/stacks/tubewomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. TubeWomp refuses to start without its sign-in settings, so a lost `.env`
   cannot leave the admin open. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

## Other womps

TubeWomp needs only AuthWomp, and uses no other womp. RiverWomp can offer people the
OPML lists they publish in TubeWomp.

## Backups

`data/tubewomp.db` holds every pipe, run and published result. web01's daily
DigitalOcean backups include it.
