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
   `https://tube.wompland.com/auth/callback`. Keep the client id and secret
   for the next step.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/tubewomp/data
   cd /opt/stacks/tubewomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. For
   `OIDC_ALLOWED_USERS`, use `*` to let every WompLand account in, each with
   their own pipes, or a placeholder such as `none` until step 6.
   TubeWomp refuses to start without its sign-in settings, so a lost `.env`
   cannot leave the admin open. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

6. **Let yourself in**, if you did not use `*`. Open https://tube.wompland.com
   and sign in. TubeWomp says your account is not on its list and shows your
   account id. Put it in `OIDC_ALLOWED_USERS` in `.env` and restart the stack.

## Backups

`data/tubewomp.db` holds every pipe, run and published result. web01's daily
DigitalOcean backups include it.
