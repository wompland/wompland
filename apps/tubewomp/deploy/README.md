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

2. **Add TubeWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an app**.
   Type the name TubeWomp and the address `https://tube.wompland.com`, and choose who may
   use it: a new app is open only to admins. Keep the client id and secret for the next
   step.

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

5. **Deploy, then approve.** Run `scripts/deploy-app` with the release tag. Then open
   TubeWomp in `/admin`, check what it asks for and choose **Approve**. Nobody can sign in
   before that.

## Other womps

TubeWomp needs only AuthWomp, and uses no other womp. RiverWomp can offer people the
OPML lists they publish in TubeWomp.

## Backups

`data/tubewomp.db` holds every pipe, run and published result. web01's daily
DigitalOcean backups include it.

## When TubeWomp asks for something new

If TubeWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://tube.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open TubeWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).
