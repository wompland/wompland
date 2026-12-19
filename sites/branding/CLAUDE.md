# WompLand branding toolkit

This site, `sites/branding` in the WompLand monorepo, is the source of truth for the WompLand brand family and the local tool that edits it. Run `pnpm install` once at the monorepo root; the commands below run in this folder, or from the root with `pnpm --filter branding <script>`.

- **Applying a brand in another project?** Read `BRANDING.md`. That is the guide for consumers; the rest of this file is about working on the toolkit itself.
- **Product context:** `PRODUCT.md` (who it's for, positioning, tone).
- **Design system:** `DESIGN.md` (Modular identity: module kit, palette rules, lockup spec, the construction grid, don'ts). Long; read the section you need.

## Commands

- `pnpm run dev`: regenerates brands and themes, then serves the toolkit at http://localhost:5173/ (home, editor at `/toolkit/edit.html?brand=<slug>`, brand guides at `/brands/<slug>/`, system guide at `/system/`, how to apply at `/usage/`).
- `pnpm run build`: same generation, then a static, read-only `dist/`.
- `pnpm run brands`: regenerate `public/brands/` from `brands/*.json` (drafts included unless `WOMPLAND_PUBLISH=1`), then the markdown pages and `llms.txt` (`scripts/build-llms.mjs`; absolute links use `SITE_URL`, default https://brand.wompland.com).
- `pnpm run themes`: rebuild `src/themes/wompland.css` and run the contrast gate (fails the build on any miss).
- `pnpm run palette`: print the palette with its ratios and fail on any gate miss.

## Deploying the public brand guide

`pnpm run build` produces the read-only guide: no draft brands, no editor page (`toolkit/edit.html` is left out of the build), no save API, and no markup between `<!-- dev-only -->` and `<!-- /dev-only -->` (the New Womp form and editing copy; stripped in `vite.config.js`). Wrap any new editing-only markup in those markers.

It is served as static files. A deploy builds a `branding-v*` release tag on the Mac and uploads `dist/` to web01, where Caddy serves it with the block in `deploy/Caddyfile`. Only tags are deployed, never `main`: merge the release pull request, then deploy its tag. `SITE_URL` (default https://brand.wompland.com, defined in `scripts/lib/site.mjs`) sets the absolute links in the markdown, sitemap and robots.txt, and replaces `%SITE_URL%` in HTML pages (the home page's JSON-LD).

## How it fits together

- Everything `pnpm run brands` and `pnpm run themes` write (`public/brands/`, `public/fonts/`, the markdown, `llms*.txt`, `sitemap.xml`, `robots.txt`, `src/themes/wompland.*`) is gitignored, because dev and the build generate different sets. The generators create their output folders, so a fresh checkout builds.
- `brands/<slug>.json` is the only hand-edited brand data: `{ slug, name, role, color, glyph, note, draft, shapes }`, nothing else. `note` says what the brand is for ("" when not written yet), edited in the editor's Brand note box. `draft: true` (the editor's Draft box) keeps a Womp out of the published guide: `pnpm run build` sets `WOMPLAND_PUBLISH=1`, and `loadBrands()` in `scripts/lib/brand-store.mjs` then leaves drafts out of every generated file. New Womps start as drafts; the master never is one. Exactly one `role: "master"` (`wompland`). Sub-brand names are `<Job>Womp` (TubeWomp), slug lowercase.
- `brands/palette.json` is generated: edit `SPEC` in `scripts/palette.mjs`, then run `node scripts/palette.mjs --write`.
- `src/brand/` is the isomorphic core (schema, palette gates, geometry, text outlining, lockups, theme tokens). The browser pages and the Node generator import the same code; keep it free of Node APIs.
- `scripts/build-brands.mjs` writes `public/brands/<slug>/` (SVG, PNG, ICO, `daisyui-theme.css`, `brand.json`) and `public/brands/index.json`. Generated: never edit by hand.
- `scripts/build-llms.mjs` writes the plain-text site for readers without JavaScript and the crawler files: `public/llms.txt`, `llms-full.txt`, `sitemap.xml` (every HTML page, from the same page list), `robots.txt`, and each page's markdown at the page's URL plus `index.md` (`index.md`, `usage/index.md`, `system/index.md`, `brands/<slug>/index.md`), each linked from its HTML page with `<link rel="alternate" type="text/markdown">`. The usage markdown is the part of `BRANDING.md` between the `public:start` / `public:end` markers, so keep that part free of local paths; `vite/usage-page.mjs` renders it into the HTML page `usage/index.html` at serve and build time. `system/index.md` mirrors `system/index.html`'s copy: change both together.
- `vite/brand-pages.mjs` serves each brand guide at `/brands/<slug>/` from the one template `toolkit/brand.html` (dev middleware; at build, a copy per brand in `dist/brands/<slug>/index.html` with the brand's title, note and favicon in the head). The old `/toolkit/brand.html?brand=<slug>` redirects (in the page in dev, a 301 in `deploy/Caddyfile` in production), and the built template is not shipped.
- `vite/brands-plugin.mjs` is the dev-only save API (`/__brands`) the editor uses; it validates, writes atomically, regenerates and fires the `wompland:brands` HMR event. It also watches `brands/`, so a brand file added, edited or deleted outside the editor is regenerated and announced the same way.
- Pages: `index.html`, `system/index.html`, `usage/index.html`, the guide template `toolkit/brand.html` and the editor `toolkit/edit.html`; scripts and CSS in `src/toolkit/`. Read pages share `base.css` + `sheet.css`, plus the masthead and footer: `<!-- partial:masthead current="/path" -->` and `<!-- partial:footer -->` are replaced with `src/partials/*.html` (`vite/partials.mjs`); `current` marks the nav link for that page's section.

## Rules when changing things

- Change brands through the editor or the `/__brands` API, not by hand-editing generated files. If you edit `brands/*.json` directly, a running `pnpm run dev` regenerates them; otherwise run `pnpm run brands && pnpm run themes` after.
- The contrast gate is the bar: WCAG 2.2 AA, body text 7:1. A change that fails `pnpm run themes` or `pnpm run palette` is not done.
- Blue is fine; blue plus a W is not (it reads as WordPress). No Womp gets a W, a letter or a circled mark on a blue tile. The palette's blue is Cornflower (hue 260), because other blues at its lightness fail the WordPress distance gate (`DESIGN.md`, "The One Blue Rule").
- The master mark is an icon, like every Womp, not a letter.
- Every public HTML page links its markdown version with `<link rel="alternate" type="text/markdown" href="...">` and the site's `llms.txt` with `<link rel="describedby" href="/llms.txt">` (as https://llmstxt.org/ recommends), and `pnpm run build` fails if a page lacks either, links a file not in `dist/`, or is missing from `sitemap.xml` (`vite/markdown-alternates.mjs`). A new page needs its markdown in `scripts/build-llms.mjs`.
- Read-page layout follows the construction grid (`DESIGN.md`, "The Construction Grid Rule"): content starts and ends on column edges, and nested layouts are subgrids (`.subgrid`, `.half`, `.quarter`) rather than their own column math.
- Leave `brands/` holding only real brands; delete any test brand you create.
- If you change what a brand ships or the rules for using it, update `BRANDING.md` to match.
