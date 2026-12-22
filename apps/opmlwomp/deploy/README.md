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

3. **Add OpmlWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an app**.
   Type the name OpmlWomp and the address `https://opml.wompland.com`, and choose who may
   use it: a new app is open only to admins. Keep the client id and secret for the next
   step.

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

6. **Deploy, then approve.** Run `scripts/deploy-app` with the release tag. Then open
   OpmlWomp in `/admin`, check what it asks for and choose **Approve**. Nobody can sign in
   before that.

## Other womps

OpmlWomp needs only AuthWomp. It can also use this womp, when its address is in
`.env`:

| Setting         | Womp      | What it adds                                                 |
| --------------- | --------- | ------------------------------------------------------------ |
| `RIVERWOMP_URL` | RiverWomp | A list's page says which of its feeds RiverWomp finds broken |

## Backups

`data/opmlwomp.db` holds everyone's lists and usernames. web01's daily
DigitalOcean backups include it.

## When OpmlWomp asks for something new

If OpmlWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://opml.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open OpmlWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).
