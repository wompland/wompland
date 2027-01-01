# Wompland

Wompland is a library of TypeScript building blocks, and the apps ("womps") built from them.

## Layout

- `packages/`: building blocks, one focused package each, named `@wompland/<name>`.
- `apps/`: womps such as `tubewomp`, `riverwomp`, `opmlwomp`, `readerwomp`, `sitewomp`, `pinwomp` and `authwomp`. A womp depends only on the packages it uses, through `workspace:*`.
- `docs/`: designs that several womps share, such as [how they authorize calls to each other](docs/authorization.md) [how they register with AuthWomp](docs/app-registration.md), and [how agents such as Claude sign in to them](docs/agents.md).

## Requirements

- Node.js 26 or later. Node runs the TypeScript source directly, so packages have no build step.
- pnpm 12.

## Commands

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm lint
pnpm format
pnpm --filter tubewomp dev     # server on :8787 and the Vite admin, which proxies /api and /p
pnpm --filter tubewomp build   # build the admin into apps/tubewomp/dist/admin
pnpm --filter tubewomp start   # server, serving the built admin
pnpm --filter riverwomp dev    # server on :8789, open to anyone, rebuilding its styles and menu script
pnpm --filter riverwomp build  # build the styles and menu script into apps/riverwomp/dist
pnpm --filter riverwomp start  # server, serving the built assets
pnpm --filter opmlwomp dev     # server on :8791, open to anyone, rebuilding its styles and scripts
pnpm --filter opmlwomp build   # build the styles and scripts into apps/opmlwomp/dist
pnpm --filter opmlwomp start   # server, serving the built assets
pnpm --filter readerwomp dev   # server on :8793, with the settings in apps/readerwomp/.env, rebuilding its styles and script
pnpm --filter readerwomp build # build the styles and script into apps/readerwomp/dist
pnpm --filter readerwomp start # server, serving the built assets
pnpm --filter sitewomp dev     # server on :8794 and its builder on :8795, with the settings in apps/sitewomp/.env
pnpm --filter sitewomp build   # build the styles and script into apps/sitewomp/dist
pnpm --filter pinwomp dev      # server on :8796, open to anyone, rebuilding its styles and scripts
pnpm --filter pinwomp build    # build the styles and scripts into apps/pinwomp/dist
pnpm --filter pinwomp start    # server, serving the built assets
pnpm --filter authwomp dev     # server on :8788, rebuilding its styles and passkey script
pnpm --filter authwomp build   # build the styles and passkey script into apps/authwomp/dist
pnpm --filter authwomp start   # server, serving the built assets
```

TubeWomp reads `PORT` (default 8787) and `TUBEWOMP_DB` (default
`data/tubewomp.db`). It refuses to start without sign-in settings unless
`TUBEWOMP_OPEN=1` is set, which opens the admin and `/api` to anyone, for local
use; `pnpm --filter tubewomp dev` sets it. To sign in with AuthWomp, set `OIDC_ISSUER`
to AuthWomp's address and `APP_URL` to TubeWomp's own, start it, and then add it by that
address in AuthWomp's `/admin` and approve it. `packages/oidc-client/README.md` describes
the other settings. Published URLs under `/p/` stay
public. Set `RIVERWOMP_URL` to RiverWomp's origin, and TubeWomp asks it each day which feeds in
published lists are broken, and looks for those sites' feeds again. `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` turn on
traces and metrics, as for AuthWomp.

## RiverWomp

RiverWomp is a feed reader that shows the newest posts first. Each person signs
in, adds rivers that each follow an OPML list, and gets public pages and files
for them under `/r/<username>/`. `apps/riverwomp/ARCHITECTURE.md` describes the
design, and `apps/riverwomp/docs/EMBED.md` shows how to put a river or a
blogroll on another site.

It refuses to start without sign-in settings unless `RIVERWOMP_OPEN=1` is set,
which lets anyone manage the rivers, for local use. Sign-in uses the same
`OIDC_ISSUER` and `APP_URL` variables as TubeWomp. Add it to AuthWomp on its own.

| Variable                                                    | Meaning                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                                      | Default 8789.                                                                                                                                                                                                                             |
| `RIVERWOMP_DB`                                              | Default `data/riverwomp.db`.                                                                                                                                                                                                              |
| `RIVERWOMP_OPEN`                                            | `1` runs without sign-in when no `OIDC_*` variable is set.                                                                                                                                                                                |
| `APP_URL`                                                   | Public base URL, such as `https://river.wompland.com`. Feeds and hubs push new posts to it, so on `localhost`, or when it is unset, RiverWomp only polls.                                                                                 |
| `OPMLWOMP_URL`, `TUBEWOMP_URL`                              | The addresses of OpmlWomp and TubeWomp, as in AuthWomp's `/admin`. With sign-in, the Add river page then offers the OPML lists the person publishes there. RiverWomp needs `opmlwomp.titles.read` and `tubewomp.titles.read` in `/admin`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | Turn on traces and metrics, as for AuthWomp.                                                                                                                                                                                              |

`apps/riverwomp/src/config.ts` also reads settings for how often feeds are
checked and how much is kept. Their defaults suit web01.

## OpmlWomp

OpmlWomp manages OPML subscription lists. Each person signs in, makes lists, and
adds feeds by pasting the address of any site or YouTube page. Each list is
published at `/l/<username>/<slug>.opml` for a feed reader to follow.
`apps/opmlwomp/ARCHITECTURE.md` describes the design.

It refuses to start without sign-in settings unless `OPMLWOMP_OPEN=1` is set, which
lets anyone manage the lists, for local use. Sign-in uses the same `OIDC_ISSUER`
and `APP_URL` variables as TubeWomp. Add it to AuthWomp on its own. It also reads `PORT` (default 8791), `OPMLWOMP_DB` (default
`data/opmlwomp.db`), and the `OTEL_*` variables, as AuthWomp does. Set
`RIVERWOMP_URL` to RiverWomp's origin, such as `https://river.wompland.com`, and
a list's page then says which of its feeds RiverWomp finds broken and links to the person's
rivers of it. With `READERWOMP_URL`, it links to ReaderWomp for a person who reads the list there.

## ReaderWomp

ReaderWomp is a feed reader built on OpmlWomp, which keeps the list of feeds, and RiverWomp,
which gathers their posts. A person signs in, connects it, chooses a list or makes a private one, and
reads its posts on the web, or in NetNewsWire with an app password from ReaderWomp's settings. `apps/readerwomp/ARCHITECTURE.md` describes the design.

It has no use without the three other womps, so it always needs `OIDC_ISSUER` and `APP_URL`, as
TubeWomp does, and `OPMLWOMP_URL` and `RIVERWOMP_URL`, the addresses of the other two as in
AuthWomp's `/admin`. Add it to AuthWomp and approve it there. It also reads `PORT` (default
8793), `READERWOMP_DB` (default `data/readerwomp.db`), `READERWOMP_TRUST_PROXY=1`
(behind a reverse proxy, to limit wrong app passwords by the client's address), and the `OTEL_*` variables, as AuthWomp
does.

## SiteWomp

SiteWomp hosts static websites, such as Eleventy sites. It builds the files of a site on the server,
puts the result live in seconds, and then commits and pushes the change to the site's repository on
GitHub. `apps/sitewomp/ARCHITECTURE.md` describes the design.

It has two programs. The server needs `OIDC_ISSUER` and `APP_URL`, as TubeWomp does, `BUILDER_URL`, the
address of the builder, and `SITES_URL`. Each site gets a subdomain of `SITES_URL`, which has to be another
domain than `APP_URL`. The server also reads `PORT` (default 8794), `SITEWOMP_DATA` (default `data`),
`SITEWOMP_WORKSPACE` (default `workspace`) and the `OTEL_*` variables, as AuthWomp does.

The builder runs the code of the sites. It reads `PORT` (default 8795) and `SITEWOMP_WORKSPACE`.
**Set `BUILDER_ALONE=1` only as root in a container of its own.** The builder then keeps the sites
apart, and ends every other process there.

To try it locally, put these in `apps/sitewomp/.env`, and open `http://<name>.sites.localhost:8794`
for a site:

```sh
OIDC_ISSUER=http://localhost:8788
APP_URL=http://localhost:8794
SITES_URL=http://sites.localhost:8794
BUILDER_URL=http://localhost:8795
```

## PinWomp

PinWomp is a bookmark manager. Each person signs in, saves pages with a bookmarklet or a form, tags
them, marks them to read later and searches them. It imports and exports the JSON of Pinboard, and
agents such as Claude can use it. `apps/pinwomp/ARCHITECTURE.md` describes the design.

It refuses to start without sign-in settings unless `PINWOMP_OPEN=1` is set, which gives everyone the
same pins, for local use. Sign-in uses the same `OIDC_ISSUER` and `APP_URL` variables as TubeWomp.
Add it to AuthWomp on its own. It also reads `PORT` (default 8796), `PINWOMP_DB` (default
`data/pinwomp.db`), and the `OTEL_*` variables, as AuthWomp does.

## AuthWomp

AuthWomp is the OpenID Connect provider for WompLand: one account signs in to
every womp. People sign in with GitHub, WordPress.com, an emailed link, or a
passkey. The first account is an admin, and admins register apps at `/admin`.
`apps/authwomp/ARCHITECTURE.md` describes the design.

To try it locally with email links printed to the console:

```sh
pnpm --filter authwomp build
AUTHWOMP_ISSUER=http://localhost:8788 AUTHWOMP_MAIL=console pnpm --filter authwomp start
```

Open http://localhost:8788/login, ask for a link, and open the link the server
logs.

| Variable                                                    | Meaning                                                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTHWOMP_ISSUER`                                           | Public base URL, such as `https://auth.wompland.com`. Required.                                                                               |
| `PORT`                                                      | Default 8788.                                                                                                                                 |
| `AUTHWOMP_DB`                                               | Default `data/authwomp.db`.                                                                                                                   |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                  | Turn on GitHub sign-in. The callback URL is `<issuer>/login/github/callback`.                                                                 |
| `WORDPRESS_CLIENT_ID`, `WORDPRESS_CLIENT_SECRET`            | Turn on WordPress.com sign-in. The callback URL is `<issuer>/login/wordpress/callback`.                                                       |
| `AUTHWOMP_MAIL`                                             | `smtp`, `brevo` or `console`. Turns on email links. `console` logs them, for dev, and runs only with a `localhost` or `127.0.0.1` issuer.     |
| `SMTP_URL`                                                  | With `smtp`: `smtps://user:pass@host:465`.                                                                                                    |
| `BREVO_API_KEY`                                             | With `brevo`.                                                                                                                                 |
| `AUTHWOMP_MAIL_FROM`                                        | Sender address, such as `AuthWomp <auth@wompland.com>`, with `smtp` or `brevo`.                                                               |
| `AUTHWOMP_TRUST_PROXY`                                      | `1` behind a reverse proxy such as Caddy, to read the client address from the last `X-Forwarded-For` entry. Default `0`.                      |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | Turn on traces and metrics over OTLP, such as `http://openobserve:5080/api/default` for OpenObserve on web01. Off when the endpoint is unset. |

Passkeys work only on the issuer's own origin, so open AuthWomp at the issuer
URL. `apps/authwomp/Dockerfile` builds an image from the repository root; it
keeps the database in a volume at `/data`.

## Commits and releases

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).
The `commit-msg` hook checks them, and `commitlint.config.js` lists the allowed
scopes. The `pre-commit` hook lints and formats staged files, and the
`pre-push` hook runs the typecheck and tests.

release-please reads the commits on `main` and keeps a release pull request
open. Merging it tags each release, for example `tubewomp-v0.1.0` or
`branding-v0.5.0`.

## Deploying a site

The sites in `sites/` are deployed from their release tags, never from `main`.
`scripts/deploy-site` builds a tag on your Mac, uploads the output to web01 and
switches the site to it in one step:

```sh
scripts/deploy-site branding branding-v0.5.0
```

Each site on web01 has a `releases/<tag>/` folder per deploy and a `current`
symlink that Caddy serves. The script keeps the five newest releases. To roll
back, run it with an older tag. A failed build or upload stops before the
switch, so the live site stays as it was.

wompland.com is not one of these sites. It lives in the
[`wompland/wompland.com`](https://github.com/wompland/wompland.com) repository and
runs on SiteWomp.

## Deploying an app

An app release builds the app's Docker image in GitHub Actions and pushes it
to `ghcr.io/wompland/<app>:<version>`. `scripts/deploy-app` then runs that
image on web01:

```sh
scripts/deploy-app authwomp authwomp-v1.0.0
```

If the new version does not answer, the script goes back to the one that ran
before. Each app's `deploy/README.md` covers the one-time server setup.

## Registry

`@wompland/*` packages publish to the private registry at https://npm.wompland.com. To install or publish from it, log in first:

```sh
npm login --registry https://npm.wompland.com
```

Packages are `private` until their API is stable enough to publish.

## License

The code is under the [MIT License](LICENSE). Anyone may run, change and share it.

These are not covered by it:

- The WompLand and "Womp" names, logos, icons and brand marks, wherever they are in this
  repository. They are trademarks. You may use them to refer to the WompLand projects,
  and keep them in copies that you run unchanged.
  [`sites/branding/LICENSE`](sites/branding/LICENSE) has the other terms.
- The Archivo and JetBrains Mono fonts, which are under the SIL Open Font License 1.1.
