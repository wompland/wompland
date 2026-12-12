# Deploying AuthWomp

AuthWomp runs on web01 as a Dockge stack in `/opt/stacks/authwomp`, behind
Caddy at https://auth.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/authwomp:<version>`.

## How a release reaches the server

1. Merging the release pull request tags the release, such as
   `authwomp-v1.0.0`.
2. The `release-please` workflow then runs `app-image`, which builds the image
   from that tag and pushes it to ghcr.io. To build a tag again, run
   `app-image` by hand from the Actions tab.
3. You deploy it from your Mac:

   ```sh
   scripts/deploy-app authwomp authwomp-v1.0.0
   ```

   The script pulls the image on web01, points `compose.yaml` at it and
   restarts the stack. If the new version does not answer within 30 seconds, it
   goes back to the version that ran before. To roll back, run it with an
   older tag.

## Setting up the server

Do this once, before the first deploy.

1. **Make the image public.** ghcr.io makes a new package private. After the
   first image is pushed, open the `authwomp` package under the wompland
   organization's packages, choose **Package settings**, and change its
   visibility to public. web01 can then pull it without logging in. Public is
   available only while the organization allows it: under
   https://github.com/organizations/wompland/settings/packages, **Package
   creation** must include **Public**. It does now, so a new app needs only
   the package step.

2. **Create the OAuth apps and mail sender.**
   - A GitHub OAuth app with the callback
     `https://auth.wompland.com/login/github/callback`.
   - A WordPress.com app with the callback
     `https://auth.wompland.com/login/wordpress/callback`.
   - A Brevo API key, or an SMTP URL, and a verified sender address.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   docker network inspect telemetry >/dev/null 2>&1 || docker network create telemetry
   mkdir -p /opt/stacks/authwomp/data
   cd /opt/stacks/authwomp
   ```

   The `telemetry` network joins AuthWomp to the OpenObserve stack in
   `/opt/stacks/openobserve`, so traces and metrics go to
   `http://openobserve:5080` inside web01 without DNS or Caddy. People open
   OpenObserve at https://telemetry.wompland.com. Both stacks need the network
   to exist before they start, so create it first when you rebuild web01.

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. The image
   runs as uid 1000, which is `shellab`, so `data/` needs no other owner.

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then:

   ```sh
   sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%Y%m%d-%H%M%S)
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

5. **Deploy and sign in.** Run `scripts/deploy-app` with the release tag. The
   first account created becomes an admin, so sign in at
   https://auth.wompland.com/account straight away.

## Backups

`data/authwomp.db` holds every account, client and signing key. web01's daily
DigitalOcean backups include it. Losing the signing key signs every app out,
and losing the database loses every account.
