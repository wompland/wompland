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

3. **Create the stack.**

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

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

6. **Add OpmlWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name OpmlWomp and the address `https://opml.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what OpmlWomp
   asks for. Check it and choose **Approve**. Nobody can sign in before that.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://opml.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

## Other womps

OpmlWomp needs only AuthWomp. It can also use these womps, when they are in `.env`:

| Setting               | Womp       | What it adds                                                                                         |
| --------------------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| `RIVERWOMP_URL`       | RiverWomp  | A list's page says which of its feeds RiverWomp finds broken, and links to the person's rivers of it |
| `READERWOMP_URL`      | ReaderWomp | A list's page links to ReaderWomp for a person who reads the list there                              |
| `RIVERWOMP_CLIENT_ID` | RiverWomp  | People can let RiverWomp read their private lists. It needs `RIVERWOMP_URL` too                      |

To link lists to the rivers and the reader that use them, AuthWomp has to know the scopes first, so
deploy in this order: AuthWomp, then RiverWomp and ReaderWomp, then OpmlWomp. In `/admin`, approve that
ReaderWomp offers its API, and then what OpmlWomp asks for: `riverwomp.list-uses.read` and
`readerwomp.list-uses.read`. Until then the page has no links, and OpmlWomp logs why.

To let people share private lists with RiverWomp:

1. Copy RiverWomp's client id from its page in AuthWomp's `/admin` to `RIVERWOMP_CLIENT_ID`, and run
   `docker compose up -d` in `/opt/stacks/opmlwomp`. For a RiverWomp that was not given a client id,
   it is `https://river.wompland.com/auth/client.json`.
2. In `/admin`, approve what OpmlWomp then asks for, which is to tell RiverWomp that a list changed.
   Until then RiverWomp finds changes when it polls.
3. In `/admin`, approve RiverWomp's request to read the lists that are shared with it. RiverWomp asks
   for that from the version that can read private lists.

## With another sign-in server

OpmlWomp can use any OpenID Connect server that you already run in place of AuthWomp. Register OpmlWomp
there with the redirect URIs `<APP_URL>/auth/callback` and `<APP_URL>/auth/signed-out`. Then set
`OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` in `.env`, and skip the step that adds
OpmlWomp to AuthWomp. What the server must support is in the
[README of the sign-in client](../../../packages/oidc-client/README.md#with-another-sign-in-server).

**That server decides who gets in.** OpmlWomp lets in everyone it signs in. With a public server, that
is everybody who has an account there.

OpmlWomp then works alone. The settings for other womps do nothing.

## Going back to an older version

Private lists stay hidden in versions that do not know them, from 1.5.2 back. Their owners do not
see them there either. They are all back after the next upgrade, with whom they are shared.

Meanwhile someone can make a public list with the slug of a hidden one. After the upgrade the public
one has the address, and the private one keeps its feeds. Its owner gives one of them another slug.

## Backups

`data/opmlwomp.db` holds everyone's lists and usernames. web01's daily
DigitalOcean backups include it.

`data/opmlwomp.db.sign-in.json` holds OpmlWomp's key and session secret, so treat a copy
of it like a password. Without it everyone signs in again, and an admin approves a new
key.

## When OpmlWomp asks for something new

If OpmlWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://opml.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open OpmlWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).

## OpmlWomp's key

OpmlWomp proves to AuthWomp who it is with its own key, once that is approved in `/admin`. Before
that it uses the client id and secret in `.env`. Approving the key ends the secret, so then
take `OIDC_CLIENT_SECRET` out of `.env`. Leave `OIDC_CLIENT_ID` and `SESSION_SECRET` there.

After any change to `.env`, run `docker compose up -d` in `/opt/stacks/opmlwomp`. A plain
`docker compose restart` goes on with the old settings.

A version of OpmlWomp from before it had a key needs a secret again. Before going back to one, open
OpmlWomp in `/admin` and choose **Use a secret instead**. That version needs all of
`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` in `.env`.

To change the key:

1. Make the next one, and restart OpmlWomp:

   ```sh
   cd /opt/stacks/opmlwomp
   docker compose exec opmlwomp node /repo/packages/oidc-client/src/change-key.ts \
     add /data/opmlwomp.db.sign-in.json
   docker compose restart
   ```

2. Open OpmlWomp in `/admin` and approve the new key.
3. Run the same commands with `keep-newest` in place of `add`.
4. Open OpmlWomp in `/admin` and take the old key away.

When someone else may have `data/opmlwomp.db.sign-in.json`, such as through a backup:

1. Delete it and restart OpmlWomp, which makes a new key and session secret. Everyone signs in
   again:

   ```sh
   cd /opt/stacks/opmlwomp
   docker compose exec opmlwomp rm /data/opmlwomp.db.sign-in.json
   docker compose restart
   ```

2. Open OpmlWomp in `/admin` at once, approve the new key and take the old key away. Until
   then the old key works.
3. If they may have `.env` too, put a new `SESSION_SECRET` in it.
