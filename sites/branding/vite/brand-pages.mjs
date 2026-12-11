// Each brand's guide lives at /brands/<slug>/, beside the brand's files. One template, toolkit/brand.html,
// is served there in dev and copied to dist/brands/<slug>/index.html at build, with the brand's name,
// note, favicon and markdown alternate in the head. The old /toolkit/brand.html?brand=<slug> address
// redirects: in src/toolkit/guide.js in dev, and with a 301 in deploy/Caddyfile, so the built template
// itself is removed from dist/.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SITE } from '../scripts/lib/site.mjs';
import { loadBrands } from '../scripts/lib/brand-store.mjs';

const TEMPLATE = 'toolkit/brand.html';
const GUIDE = /^\/brands\/([a-z]+)\/(?:index\.html)?(?:[?#].*)?$/;
const BARE = /^\/brands\/([a-z]+)(\?.*)?$/;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function readBrand(root, slug) {
  const file = resolve(root, 'brands', `${slug}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** The template's head and body, set for one brand. Throws if the template no longer has what it replaces. */
function forBrand(html, b) {
  const swap = (s, from, to) => {
    if (!s.includes(from)) throw new Error(`${TEMPLATE}: expected ${from}`);
    return s.replace(from, to);
  };
  const head = [
    `<title>${esc(b.name)} brand guide · WompLand</title>`,
    ...(b.note ? [`<meta name="description" content="${esc(b.note)}">`] : []),
    `<link rel="alternate" type="text/markdown" href="/brands/${b.slug}/index.md" title="${esc(b.name)} brand guide (markdown)">`,
  ].join('\n  ');
  let out = swap(html, '<title>Brand guide · WompLand</title>', head);
  out = swap(out, 'href="/brands/wompland/favicon.svg"', `href="/brands/${b.slug}/favicon.svg"`);
  // What a reader without JavaScript gets, such as an agent whose fetch tool keeps only the body text:
  // the brand's name and note, and absolute links to the same guide as markdown and data. guide.js replaces it.
  const base = `${SITE}/brands/${b.slug}`;
  out = swap(out, '<p class="muted">Loading the brand guide…</p>', [
    `<h1 class="h1">${esc(b.name)} brand guide</h1>`,
    ...(b.note ? [`<p>${esc(b.note)}</p>`] : []),
    `<p class="muted">Loading the brand guide… Agents and scripts can read <a href="${base}/index.md">this guide as markdown</a>, the brand's <a href="${base}/brand.json">brand.json</a>, or <a href="${SITE}/llms.txt">llms.txt</a> for every brand.</p>`,
  ].join(''));
  return swap(out, '<body data-brand="wompland">', `<body data-brand="${b.slug}">`);
}

export default function brandPages() {
  let root = process.cwd();
  let outDir = 'dist';
  let build = false;
  return {
    name: 'wompland:brand-pages',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
      build = config.command === 'build';
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const url = req.url ?? '';
          const bare = BARE.exec(url);
          if (bare && readBrand(root, bare[1])) {
            res.statusCode = 301;
            res.setHeader('Location', `/brands/${bare[1]}/${bare[2] ?? ''}`);
            return res.end();
          }
          const m = GUIDE.exec(url);
          const brand = m && readBrand(root, m[1]);
          if (!brand) return next();
          const html = await server.transformIndexHtml(url, forBrand(readFileSync(resolve(root, TEMPLATE), 'utf8'), brand));
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(html);
        } catch (e) {
          next(e);
        }
      });
    },
    // After Vite has written the built template and copied public/ (which holds dist/brands/<slug>/).
    closeBundle: {
      sequential: true,
      handler() {
        if (!build) return;
        const built = resolve(outDir, TEMPLATE);
        const html = readFileSync(built, 'utf8');
        // Drafts reach dist/ only if public/ was generated for dev; `pnpm run build` regenerates it without them.
        const leaked = loadBrands({ drafts: true }).filter((b) => b.draft && existsSync(resolve(outDir, 'brands', b.slug)));
        if (leaked.length) throw new Error(`draft brands in dist/ (${leaked.map((b) => b.slug).join(', ')}): build with pnpm run build, not vite build`);
        for (const b of loadBrands({ drafts: false })) {
          const dir = resolve(outDir, 'brands', b.slug);
          mkdirSync(dir, { recursive: true });
          writeFileSync(resolve(dir, 'index.html'), forBrand(html, b));
        }
        rmSync(built);
      },
    },
  };
}
