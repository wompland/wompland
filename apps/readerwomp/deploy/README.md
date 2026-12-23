# Deploying ReaderWomp

ReaderWomp runs on web01 as a Dockge stack in `/opt/stacks/readerwomp`, behind
Caddy at https://reader.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/readerwomp:<version>`. Releases
reach the server the same way as AuthWomp's; see
`apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app readerwomp readerwomp-v0.1.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Point the domain at web01.** Add a DNS record for `reader.wompland.com`.

2. **Make the image public.** After the first image is pushed, open the
   `readerwomp` package under the wompland organization's packages, choose
   **Package settings**, and change its visibility to public.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/readerwomp/data
   cd /opt/stacks/readerwomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. ReaderWomp
   refuses to start without the addresses of AuthWomp, OpmlWomp and RiverWomp, and
   says which one is missing. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

6. **Add ReaderWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name ReaderWomp and the address `https://reader.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what ReaderWomp
   asks for. Check it and choose **Approve**. Nobody can sign in before that.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://reader.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

## What the other womps need

People can sign in to ReaderWomp as soon as it is approved. Before they can connect it, each of
these is needed. ReaderWomp's setup page names what is missing.

1. An AuthWomp and an OpmlWomp that know the scopes ReaderWomp asks for. ReaderWomp's
   page in `/admin` names the ones that this AuthWomp does not know.
2. OpmlWomp and RiverWomp approved in `/admin` with their APIs, at the same addresses as in
   ReaderWomp's `.env`.
3. ReaderWomp's scopes, and that it may keep connections, approved in `/admin`.

A connection has only what was approved when the person agreed to it. After you approve more,
each person chooses **Connect again** in ReaderWomp's settings.

## Backups

`data/readerwomp.db` holds which list each person reads, their connections, and their posts with
what they read and starred. The lists themselves are in OpmlWomp. web01's daily DigitalOcean
backups include it. Without it, each person connects again and chooses their list again, and what
they read and starred is lost. RiverWomp has only the posts of the last 30 days.

A post takes about 4.5 KB with 3 KB of text, so 100,000 posts take about 450 MB. The file does not
get smaller when posts are deleted. New posts use the room.

`data/readerwomp.db.sign-in.json` holds ReaderWomp's key and session secret, so treat a copy
of it like a password. Together with `data/readerwomp.db`, it lets someone use OpmlWomp and
RiverWomp as the people who connected ReaderWomp. Without it everyone signs in again, and an admin approves a new
key.

## When ReaderWomp asks for something new

After a deploy, open ReaderWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).

## ReaderWomp's key

ReaderWomp proves to AuthWomp who it is with its own key, which it makes at its first start.

After any change to `.env`, run `docker compose up -d` in `/opt/stacks/readerwomp`. A plain
`docker compose restart` goes on with the old settings.

To change the key:

1. Make the next one, and restart ReaderWomp:

   ```sh
   cd /opt/stacks/readerwomp
   docker compose exec readerwomp node /repo/packages/oidc-client/src/change-key.ts \
     add /data/readerwomp.db.sign-in.json
   docker compose restart
   ```

2. Open ReaderWomp in `/admin` and approve the new key.
3. Run the same commands with `keep-newest` in place of `add`.
4. Open ReaderWomp in `/admin` and take the old key away.

When someone else may have `data/readerwomp.db.sign-in.json`, such as through a backup:

1. Delete it and restart ReaderWomp, which makes a new key and session secret. Everyone signs in
   again:

   ```sh
   cd /opt/stacks/readerwomp
   docker compose exec readerwomp rm /data/readerwomp.db.sign-in.json
   docker compose restart
   ```

2. Open ReaderWomp in `/admin` at once, approve the new key and take the old key away. Until
   then the old key works.
3. When `data/readerwomp.db` may have leaked too, whoever has both could use the connections
   until step 2 is done. Taking the old key away ends that. The connections go on working with
   the new key.
4. If they may have `.env` too, and it has a `SESSION_SECRET`, put a new one in it.
