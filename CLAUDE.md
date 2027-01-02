# Wompland

Wompland is a pnpm monorepo. `packages/` holds TypeScript building blocks,
published as `@wompland/*`. `apps/` holds the products built from them, called
womps, such as `tubewomp`, `riverwomp`, `opmlwomp`, `readerwomp`, `sitewomp`, `pinwomp` and `authwomp`. `sites/` holds the
static websites, such as `branding` (brand.wompland.com). Sites are not womps.
wompland.com is not here: it lives in the `wompland/wompland.com` repository and runs on SiteWomp.

## Philosophy

Write code to the standards of Robert C. Martin's _Clean Code_. Prefer simple
over complex.

When code starts to get complex, stop and ask: **What can we remove or change
to keep this simple?** Look for something to remove or change before you add a
layer, an option or a special case.

In practice:

- **Names reveal intent.** A name says what a thing is or does, so it needs no
  comment to explain it. Use one word for each concept across the codebase.
- **Functions are small and do one thing.** Each function works at one level of
  abstraction. If a function needs section comments, split it.
- **Functions take few arguments.** Zero to two is best. More than three usually
  means a type is missing.
- **Functions have no hidden side effects.** A function does what its name says
  and nothing more. It either changes state or returns information, not both.
- **Each piece of knowledge lives in one place.** Remove duplicated knowledge.
  Code that only looks alike is not duplication.
- **Comments explain why, not what.** If code needs a comment to say what it
  does, rename or restructure it instead. Delete commented-out code.
- **Errors are explicit.** Throw an error that says what went wrong. Don't
  return `null` or an error code that the caller has to remember to check.
- **Each module has one reason to change.** If a module changes for two
  different reasons, split it.
- **Tests are clean code too.** Each test is fast, independent and repeatable,
  and checks one concept.
- **Leave code cleaner than you found it.**

## Packages

- `@wompland/client-address`: finds the address a request came from, also behind a
  reverse proxy.
- `@wompland/domain`: the types and interfaces womps use to communicate with
  each other. It contains types only, with no runtime code and no dependencies.
  Anything may depend on it, and it depends on nothing.
- `@wompland/oidc-client`: signs people in to a womp with AuthWomp, keeps their
  session in a sealed cookie, and gets and checks the tokens womps call each
  other with.
- `@wompland/outbound`: fetches addresses that people supply, refusing private
  networks and bodies that are too long.
- `@wompland/pages`: the parts that are the same on every womp's pages: the head, the header with
  the app menu, and the security headers.
- `@wompland/rsscloud`: tells an rssCloud server when a document a womp publishes
  has changed.
- `@wompland/shutdown`: stops a womp when Docker asks, without cutting off its requests.
- `@wompland/sqlite`: a thin query layer over `node:sqlite` that runs a womp's
  migrations.
- `@wompland/styles`: the look that every womp shares. A womp's style sheet imports it, and pages use
  daisyUI's class names. Change how a component looks here, never in one womp.
- `@wompland/telemetry`: starts OpenTelemetry for a womp and traces its Hono
  requests.

Node does not strip types from files under `node_modules`, so an app's
Dockerfile keeps the workspace layout, where `@wompland/*` dependencies are
links into `packages/`. Copy `apps/authwomp/Dockerfile`.

## Adding a package, app or site

1. Copy the layout of an existing one. A package or app has a `package.json`,
   a `tsconfig.json` that extends `../../tsconfig.base.json`, and `src/`. A
   package's `exports` points at `./src/index.ts`. Node runs TypeScript
   directly, so there is no build step. A site needs only a private
   `package.json` with a `version`, so pnpm and release-please see it.
2. Add its scope to `commitlint.config.js`.
3. Add it to `release-please-config.json` and `.release-please-manifest.json`.

## Routes

- Each subject has a route file of its own, with one function that returns its routes, such as
  `manageFolderRoutes` in `manage-folders.ts`.
- A parent, such as `manage.ts`, mounts them. It also holds what they share: the sign-in and
  origin checks, the body limit and the error pages.
- The function takes one argument, `deps`.
- It only wires addresses to handlers. Code that gathers what a page shows, or reads a form,
  goes outside it.

Copy `manage.ts` and `manage-*.ts` in `apps/opmlwomp/src/http`, or `admin.ts` and `admin-*.ts`
in `apps/authwomp/src/server`.

## Worktrees

Several sessions work on this repository at once. Make every change in a worktree of your own
under `.claude/worktrees/`, never in the main checkout. Git ignores that folder.

## Tests

Each package and app tests itself. `tests/womps` runs the apps together, each in its own
process with its own settings, as someone who hosts them does. Everything is open source, so
every womp must work with only AuthWomp and no other womp. ReaderWomp is the exception: it is
built on OpmlWomp and RiverWomp, and does not start without their addresses.

## Commits

Use Conventional Commits. The hooks check the message, lint and format staged
files, and run the typecheck and tests before a push.

## Releases

Each package, app and site has its own version, changelog and tag, for example
`branding-v0.5.0`. release-please keeps one release pull request for all of
them, and merging it tags each one with releasable changes. A commit counts
toward a component when it changes files under that component's folder, so
keep each commit to one component and name it in the scope. Only `feat` and
`fix` commits, or a `BREAKING CHANGE`, open a release. Sites are deployed from
these tags, never from `main`, with `scripts/deploy-site <site> <tag>`. An app
release also builds its image to `ghcr.io/wompland/<app>:<version>`, which
`scripts/deploy-app <app> <tag>` puts live.
