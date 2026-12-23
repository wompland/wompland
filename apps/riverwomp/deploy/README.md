# Deploying RiverWomp

RiverWomp runs on web01 as a Dockge stack in `/opt/stacks/riverwomp`, behind
Caddy at https://river.wompland.com. Each release has its own image, built by
GitHub Actions and pushed to `ghcr.io/wompland/riverwomp:<version>`. Releases
reach the server the same way as AuthWomp's; see
`apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app riverwomp riverwomp-v0.1.0
```

## Setting up the server

Do this once, before the first deploy.

1. **Point the domain at web01.** Add a DNS record for `river.wompland.com`.

2. **Make the image public.** After the first image is pushed, open the
   `riverwomp` package under the wompland organization's packages, choose
   **Package settings**, and change its visibility to public.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/riverwomp/data
   cd /opt/stacks/riverwomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename
   `env.example` to `.env`, fill it in and run `chmod 600 .env`. RiverWomp
   refuses to start without its sign-in settings, so a lost `.env` cannot let
   just anyone change rivers. The `telemetry` network must exist already;
   AuthWomp's setup creates it.

4. **Add the Caddy block.** Add `Caddyfile` from this folder to
   `/etc/caddy/Caddyfile`, then back it up, validate and reload as AuthWomp's
   README shows.

5. **Deploy.** Run `scripts/deploy-app` with the release tag.

6. **Add RiverWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name RiverWomp and the address `https://river.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what RiverWomp
   asks for. Check it and choose **Approve**. Nobody can sign in before that. Its lists
   from OpmlWomp and TubeWomp can be approved only once those are approved themselves.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://river.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

## Other womps

RiverWomp needs only AuthWomp. Without other womps, people type the address of any
OPML list. It can also use these, when their addresses are in `.env`:

| Setting        | Womp     | What it adds                                                                                                        |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `OPMLWOMP_URL` | OpmlWomp | The Add river page offers the lists that the person has in OpmlWomp, and private lists can be shared with RiverWomp |
| `TUBEWOMP_URL` | TubeWomp | The Add river page offers the OPML lists that they publish in TubeWomp                                              |

An admin of AuthWomp also has to allow it: in `/admin`, that womp needs its API set, and
RiverWomp needs its scope. Until then the page says that it could not reach the womp.

### Reading private lists

RiverWomp can follow a person's private OpmlWomp list, for that person only. It sends its own token
for this only to `OPMLWOMP_URL`, so that must be exactly OpmlWomp's `APP_URL`. OpmlWomp has to be
1.6.0 or later. Do these steps in this order. Until they are done, private lists are not found and
everything else works as before.

1. Deploy this RiverWomp.
2. Open RiverWomp in `/admin` and approve that it offers its API, and that it reads the lists shared
   with it (`opmlwomp.shared-lists.read`).
3. Give OpmlWomp RiverWomp's client id, as
   [its README](../../opmlwomp/deploy/README.md) says. Its lists then have **Let RiverWomp read it**.
4. Open OpmlWomp in `/admin` and approve that it tells RiverWomp of changes
   (`riverwomp.lists.notify`). Without this RiverWomp finds them by itself, within 5 minutes
   (`OPML_TTL_MINUTES`).

A list that OpmlWomp answers with 404 is now gone from its rivers at once. Older versions kept
showing the last copy.

### Womps that use RiverWomp

Other womps can also use RiverWomp. ReaderWomp makes private rivers for people, and these
settings let RiverWomp say so by name:

| Setting                | What it adds                                                             |
| ---------------------- | ------------------------------------------------------------------------ |
| `READERWOMP_URL`       | A river that ReaderWomp made says "Private, used by ReaderWomp"          |
| `READERWOMP_CLIENT_ID` | The same, for a ReaderWomp that AuthWomp gave a client id. Copy it there |

ReaderWomp can do this once an admin has approved in `/admin` that RiverWomp offers its API, and
then what ReaderWomp asks for.

### The upgrade that adds the posts API

The version after 1.10.0 gives every post a number when it first starts. That took 3 seconds for
100,000 posts on a laptop, and takes longer on a small server. RiverWomp answers when it is done.

It also reads every feed in full once more, to learn the authors and the full texts of posts it already
has. Posts that are no longer in their feed keep what they have. Each feed is
read at its next regular check, so this is spread over half an hour, or six hours for feeds that push.
Reading 2,300 feeds of 57 KB took 7 seconds of processor time in all.

The full texts make the database about a quarter larger. With 329 public feeds of personal blogs, of
which 241 had 1,955 posts from the last 30 days, it went from 10.1 to 12.5 MB.

## With another sign-in server

RiverWomp can use any OpenID Connect server that you already run in place of AuthWomp. Register RiverWomp
there with the redirect URIs `<APP_URL>/auth/callback` and `<APP_URL>/auth/signed-out`. Then set
`OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` in `.env`, and skip the step that adds
RiverWomp to AuthWomp. What the server must support is in the
[README of the sign-in client](../../../packages/oidc-client/README.md#with-another-sign-in-server).

**That server decides who gets in.** RiverWomp lets in everyone it signs in. With a public server, that
is everybody who has an account there.

RiverWomp then works alone. People type the address of any public list, and the settings for other womps
do nothing.

## Going back to an older version

Versions up to 1.10.0 do not know private rivers or private lists. After going back to one of them:

- Private rivers are gone from every page, also for their owners. They are all back after the next
  upgrade. Do that within 30 days (`FEED_RETENTION_DAYS`): after that the old version deletes the
  posts of feeds that only private rivers use, and the upgrade reads those feeds again.
- Until then, someone who already knows the exact address of such a feed can get its stored posts
  from `/getfeed` and `/getfeeditems`.
- The same goes for the feeds of private lists. The lists themselves stay hidden: the older version
  has no token for them, and deletes its copies when it starts.
- After the upgrade a river of a private list is back within 5 minutes, when RiverWomp next checks it.
- ReaderWomp gets no new posts until the upgrade, and loses none. Then it gets what changed in the
  meantime. It can get the posts of a list again that the older version read, which changes nothing.
- The older version stores no authors and no full texts. After the upgrade, the posts that it stored or
  changed get theirs when their feed next changes. Until then ReaderWomp has their descriptions.
- Someone can make a public river with the slug of a hidden one. After the upgrade the public one has
  the address, and the owner gives one of them another slug.

## Backups

`data/riverwomp.db` holds everyone's rivers and usernames, and the posts read
from their feeds. web01's daily DigitalOcean backups include it.

`data/riverwomp.db.sign-in.json` holds RiverWomp's key and session secret, so treat a
copy of it like a password. Without it everyone signs in again, and an admin approves a
new key.

After you put back a `riverwomp.db` from a backup, start RiverWomp and run this once in
`/opt/stacks/riverwomp`. ReaderWomp then reads every post again. Without it, ReaderWomp can miss posts
and keep some that RiverWomp no longer has, because the numbers of the changes start again from the
backup:

```sh
docker compose exec riverwomp node -e "new (require('node:sqlite').DatabaseSync)('/data/riverwomp.db', { timeout: 5000 }).exec('UPDATE changes SET latest = latest + 1000000000, removals_forgotten_to = latest + 1000000000')"
```

## When RiverWomp asks for something new

If RiverWomp was added before it had a document, first give it its address: open it in
`/admin`, type `https://river.wompland.com` under **Address** and choose
**Use this address**. It keeps its client id, secret, sign-ins and connections.

After a deploy, open RiverWomp in `/admin`. The page shows what is not approved yet, with
**Approve**. Until then the old settings go on working. See
[How a womp registers with AuthWomp](../../../docs/app-registration.md).

## RiverWomp's key

RiverWomp proves to AuthWomp who it is with its own key, once that is approved in `/admin`. Before
that it uses the client id and secret in `.env`. Approving the key ends the secret, so then
take `OIDC_CLIENT_SECRET` out of `.env`. Leave `OIDC_CLIENT_ID` and `SESSION_SECRET` there.

After any change to `.env`, run `docker compose up -d` in `/opt/stacks/riverwomp`. A plain
`docker compose restart` goes on with the old settings.

A version of RiverWomp from before it had a key needs a secret again. Before going back to one, open
RiverWomp in `/admin` and choose **Use a secret instead**. That version needs all of
`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` in `.env`.

To change the key:

1. Make the next one, and restart RiverWomp:

   ```sh
   cd /opt/stacks/riverwomp
   docker compose exec riverwomp node /repo/packages/oidc-client/src/change-key.ts \
     add /data/riverwomp.db.sign-in.json
   docker compose restart
   ```

2. Open RiverWomp in `/admin` and approve the new key.
3. Run the same commands with `keep-newest` in place of `add`.
4. Open RiverWomp in `/admin` and take the old key away.

When someone else may have `data/riverwomp.db.sign-in.json`, such as through a backup:

1. Delete it and restart RiverWomp, which makes a new key and session secret. Everyone signs in
   again:

   ```sh
   cd /opt/stacks/riverwomp
   docker compose exec riverwomp rm /data/riverwomp.db.sign-in.json
   docker compose restart
   ```

2. Open RiverWomp in `/admin` at once, approve the new key and take the old key away. Until
   then the old key works.
3. If they may have `.env` too, put a new `SESSION_SECRET` in it.
