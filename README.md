# Wompland

Wompland is a library of TypeScript building blocks, and the apps ("womps") built from them.

## Layout

- `packages/`: building blocks, one focused package each, named `@wompland/<name>`.
- `apps/`: womps such as `blog-womp`. A womp depends only on the packages it uses, through `workspace:*`.

## Requirements

- Node.js 26 or later. Node runs the TypeScript source directly, so packages have no build step.
- pnpm 12.

## Commands

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm --filter blog-womp start
```

## Registry

`@wompland/*` packages publish to the private registry at https://npm.wompland.com. To install or publish from it, log in first:

```sh
npm login --registry https://npm.wompland.com
```

Packages are `private` until their API is stable enough to publish.
