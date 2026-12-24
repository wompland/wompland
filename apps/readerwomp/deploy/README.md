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

6. **Get the other womps ready.** Do all of [What the other womps need](#what-the-other-womps-need).

7. **Add ReaderWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an
   app**. Type the name ReaderWomp and the address `https://reader.wompland.com`, and choose
   who may use it: a new app is open only to admins. AuthWomp then shows what ReaderWomp
   asks for: to use OpmlWomp and RiverWomp for people, and to keep connections. Check it and choose
   **Approve**. Nobody can sign in before that. Then tick **Part of WompLand** and choose **Save**,
   so that ReaderWomp asks nobody for permission to use the other two.

   If AuthWomp shows a client id and secret instead, it could not read
   `https://reader.wompland.com/auth/client.json`. Delete the app, fix that and add it again.

   If the page says that OpmlWomp or RiverWomp is not set up here, its API is not approved yet, or
   its address in ReaderWomp's `.env` is not its own `APP_URL`.

8. **Try it.** Sign in at https://reader.wompland.com and make a list. It is private, so
   this tries every setting below. You land in the reader, which says that your list has no feeds
   yet. Add one in OpmlWomp, and its posts come within a few minutes.

## What the other womps need

ReaderWomp needs AuthWomp 1.12.0, OpmlWomp 1.6.0 and a RiverWomp after 1.10.0, or later ones. Do
these steps in this order. Each womp has to be approved before the next one can ask for its API.

1. **RiverWomp.** Deploy it with `OPMLWOMP_URL` in its `.env`. Open RiverWomp in `/admin` and approve
   that it offers its API, and that it reads the lists shared with it
   (`opmlwomp.shared-lists.read`). If that page says that OpmlWomp is not set up here, open OpmlWomp
   in `/admin` first, and approve that it offers its API.

2. **OpmlWomp.** Copy the client id from RiverWomp's page in `/admin` to `RIVERWOMP_CLIENT_ID` in
   `/opt/stacks/opmlwomp/.env`. `RIVERWOMP_URL` has to be there too. Run `docker compose up -d` in
   that folder. Then open OpmlWomp in `/admin` and approve that it tells RiverWomp of changes
   (`riverwomp.lists.notify`). Without that, RiverWomp finds changes a few minutes later.

3. **RiverWomp again.** Put `READERWOMP_URL=https://reader.wompland.com` in
   `/opt/stacks/riverwomp/.env` and run `docker compose up -d` in that folder. RiverWomp then says
   which rivers ReaderWomp made. Fill in `READERWOMP_CLIENT_ID` only if AuthWomp gave ReaderWomp a
   client id and secret.

Whoever uses ReaderWomp also needs access to OpmlWomp and RiverWomp in `/admin`.

ReaderWomp says what is missing:

| It says                                         | Do this                                                        |
| ----------------------------------------------- | -------------------------------------------------------------- |
| AuthWomp does not let ReaderWomp do this yet    | Approve it on ReaderWomp's page in `/admin`                    |
| OpmlWomp does not know RiverWomp                | Step 2                                                         |
| RiverWomp follows your list, but cannot read it | Step 1, and compare the client id in step 2 with the one there |
| RiverWomp can't give posts yet                  | Deploy a newer RiverWomp. The posts then come by themselves    |

After you approve more, everyone has it at once, when ReaderWomp is **Part of WompLand** in `/admin`.
That needs an AuthWomp after 1.13.0. Without it, AuthWomp asks each person before ReaderWomp connects,
and after you approve more, each person chooses **Try again** in ReaderWomp's settings.

## With another sign-in server

ReaderWomp needs AuthWomp, because it gets its lists and posts from other womps, and only AuthWomp
lets womps call each other. With another OpenID Connect server, people can sign in, and every page
says that ReaderWomp cannot work there.

## NetNewsWire and other apps

Put `READERWOMP_TRUST_PROXY=1` in `/opt/stacks/readerwomp/.env`, as in `env.example`, and run
`docker compose up -d`. Then try it:

1. Open **Settings** in ReaderWomp, and make an app password under **Apps**.
2. In NetNewsWire, add an account of the type **FreshRSS**, with the server address, username and
   password that the page shows.

When you take away someone's access to ReaderWomp in `/admin`, their apps stop within about 10
minutes.

**Going back to a version without this** stops the apps, which get errors and keep what they have.
The app passwords stay in the database, and work again with the newer version.

## Checking that no post is missing

A script reads the original feeds and compares them with the posts in ReaderWomp. Run it while
ReaderWomp runs:

```sh
cd /opt/stacks/readerwomp
docker compose exec readerwomp node src/compare-feeds.ts
```

When several people use ReaderWomp, the script lists their account ids and stops. Run it again with one of
them at the end. In AuthWomp's `/admin`, each person's page shows their account id.

The script prints totals, and then each post that is missing or extra under its feed, with the reason
when that is known. It ends with one of these exit codes:

| Exit code | Meaning                                                                     |
| --------- | --------------------------------------------------------------------------- |
| 0         | Nothing is missing or extra in the feeds that could be read                 |
| 1         | At least one post is missing or extra                                       |
| 2         | Nothing was compared, such as before the first sync. The last line says why |

- **Normal differences** are only counted. Examples are posts older than the 30 days that RiverWomp keeps,
  and posts that left the feed when newer ones came. A post from the 6 hours before the last sync
  can still be on its way, so run the script again after 6 hours when it counts some.
- **A missing post** under a feed that RiverWomp cannot read comes when RiverWomp can read the feed again.
  Any other one is worth a look.
- **An extra post** is usually one that its author deleted. ReaderWomp keeps those.
- **Feeds that could not be read** are listed and do not change the exit code. Some sites refuse the
  script or are away for a while.

The script changes nothing in the database. It asks each site for one feed at a time, and 2 sites at
once. Its output has titles of someone's feeds and posts, so treat it as private. It has no addresses
of feeds, because those can hold a key.

## Backups

`data/readerwomp.db` holds which list each person reads, their connections, and their posts with
what they read and starred. It has app passwords only as hashes that nobody can
sign in with. The lists themselves are in OpmlWomp. web01's daily DigitalOcean
backups include it. Without it, each person chooses their list again, which finds
the same river in RiverWomp, and what they read and starred is lost. RiverWomp has only the posts of the last 30 days.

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
