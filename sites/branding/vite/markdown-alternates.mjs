// Build gate, after https://llmstxt.org/: every HTML page in dist/ links its markdown version with
// <link rel="alternate" type="text/markdown" href="..."> and the site's llms.txt with
// <link rel="describedby" href="/llms.txt">, both files are in dist/, and dist/sitemap.xml lists the page.
// Runs after every other closeBundle hook (brand-pages writes the brand guides there).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const ALTERNATE = /<link\b(?=[^>]*\brel="alternate")(?=[^>]*\btype="text\/markdown")[^>]*\bhref="([^"]+)"/;
const DESCRIBEDBY = /<link\b(?=[^>]*\brel="describedby")[^>]*\bhref="([^"]+)"/;

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = resolve(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : e.name.endsWith('.html') ? [p] : [];
  });
}

export default function markdownAlternates() {
  let outDir = 'dist';
  return {
    name: 'wompland:markdown-alternates',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const sitemap = existsSync(resolve(outDir, 'sitemap.xml')) ? readFileSync(resolve(outDir, 'sitemap.xml'), 'utf8') : '';
        const listed = new Set([...sitemap.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)<\/loc>/g)].map((m) => m[1]));
        const problems = htmlFiles(outDir).flatMap((file) => {
          const page = '/' + relative(outDir, file);
          const html = readFileSync(file, 'utf8');
          const inBuild = (href) => href.startsWith('/') && existsSync(resolve(outDir, href.slice(1)));
          const out = [];
          const md = ALTERNATE.exec(html)?.[1];
          if (!md) out.push(`${page}: no <link rel="alternate" type="text/markdown">`);
          else if (!inBuild(md)) out.push(`${page}: markdown alternate ${md} is not in the build`);
          const llms = DESCRIBEDBY.exec(html)?.[1];
          if (llms !== '/llms.txt') out.push(`${page}: no <link rel="describedby" href="/llms.txt">`);
          else if (!inBuild(llms)) out.push(`${page}: /llms.txt is not in the build`);
          if (!listed.has(page.replace(/index\.html$/, ''))) out.push(`${page}: not in sitemap.xml`);
          return out;
        });
        if (problems.length) throw new Error(`Every page needs its markdown and llms.txt links and a sitemap entry:\n  ${problems.join('\n  ')}`);
      },
    },
  };
}
