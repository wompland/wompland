# Deploying OpmlWomp

OpmlWomp runs on web01 as a Dockge stack in `/opt/stacks/opmlwomp`, behind
Caddy at https://opml.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/opmlwomp:<version>`. Releases
reach the server the same way as AuthWomp's; see
`apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app opmlwomp opmlwomp-v0.1.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Point the domain at web01.** Add a DNS record for `opml.wompland.com`.

2. **Make the image public.** After the first image is pushed, open the
   `opmlwomp` package under the wompland organization's packages, choose
   **Package settings**, and change its visibility to public.

3. **Register OpmlWomp in AuthWomp.** At https://auth.wompland.com/admin, add
   a confidential client named OpmlWomp with the redirect URI
   `https://opml.wompland.com/auth/callback`. Choose who may use it: a new app
   is open only to admins. To put it in the app menu, set the App URL to
   `https://opml.wompland.com/` and the Logo URL to
   `https://opml.wompland.com/favicon.svg`. Keep the client id and secret for
   the next step.

4. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/opmlwomp/data
   cd /opt/stacks/opmlwomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. OpmlWomp
   refuses to start without its sign-in settings, so a lost `.env` cannot let
   just anyone change lists. The `telemetry` network must exist already;
   AuthWomp's setup creates it. `RIVERWOMP_URL` is optional; without it, lists do
   not say which of their feeds are broken.

5. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

6. **Deploy.** Run `scripts/deploy-app` with the release tag.

## Other womps

OpmlWomp needs only AuthWomp. It can also use this womp, when its address is in
`.env`:

| Setting         | Womp      | What it adds                                                 |
| --------------- | --------- | ------------------------------------------------------------ |
| `RIVERWOMP_URL` | RiverWomp | A list's page says which of its feeds RiverWomp finds broken |

## Backups

`data/opmlwomp.db` holds everyone's lists and usernames. web01's daily
DigitalOcean backups include it.
