import { readFileSync } from 'node:fs';
import { html, raw } from 'hono/html';
import MarkdownIt from 'markdown-it';

import { assetUrl, pageLayout, type Html } from './layout.ts';

export const GUIDE_PATH = '/embed';

/** The guide is written once, for the repository and for this page. */
const GUIDE_FILE = new URL('../../docs/EMBED.md', import.meta.url);

/**
 * docs/EMBED.md as a page. The file is ours, so unlike a post it needs no sanitizer,
 * and it keeps markdown's tables. src/client/copy-code.ts gives each code block a
 * Copy button.
 */
export function guidePage(): Html {
  const markdown = new MarkdownIt({ linkify: true });
  const body = markdown.render(readFileSync(GUIDE_FILE, 'utf8'));
  const head = html`<script type="module" src="${assetUrl('copy-code.js')}"></script>`;
  return pageLayout(
    { title: 'Embed a blogroll or a river', head },
    html`<article class="guide" data-copyable>${raw(body)}</article>`,
  );
}
