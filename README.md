# Wompland

Wompland is a library of TypeScript building blocks, and the apps ("womps") built from them.

## Layout

- `packages/`: building blocks, one focused package each, named `@wompland/<name>`.
- `apps/`: womps such as `tubewomp`. A womp depends only on the packages it uses, through `workspace:*`.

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
```

TubeWomp reads `PORT` (default 8787), `TUBEWOMP_DB` (default `data/tubewomp.db`)
and `TUBEWOMP_ADMIN_PASSWORD`, which turns on HTTP Basic auth as `admin` for the
admin and `/api`.

## Commits and releases

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).
The `commit-msg` hook checks them, and `commitlint.config.js` lists the allowed
scopes. The `pre-commit` hook lints and formats staged files, and the
`pre-push` hook runs the typecheck and tests.

release-please reads the commits on `main` and keeps a separate release pull
request open for each app, package or site with releasable changes. Merging
one tags only that release, for example `tubewomp-v0.1.0` or `homepage-v0.1.0`.

## Registry

`@wompland/*` packages publish to the private registry at https://npm.wompland.com. To install or publish from it, log in first:

```sh
npm login --registry https://npm.wompland.com
```

Packages are `private` until their API is stable enough to publish.
