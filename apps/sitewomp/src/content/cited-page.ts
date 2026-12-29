import type { OutboundFetch } from '@wompland/outbound';
import { Parser } from 'htmlparser2';

import { SiteProblem } from '../site-problem.ts';
import { readHtml } from './html-page.ts';
import { oneLine } from './one-line.ts';
import type { Cite } from './post-kinds.ts';

const MAX_TEXT_LENGTH = 300;

/** Asks a page what it is, for a post about it. */
export async function readCitedPage(fetch: OutboundFetch, address: string): Promise<Cite> {
  const url = URL.parse(address);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    throw new SiteProblem('Use an address that starts with https://.');
  }
  try {
    const page = await readHtml(fetch, url.href);
    if (!page.isThere) throw new Error('There is no such page');
    return citeFrom(page.html, url);
  } catch {
    throw new SiteProblem('The page could not be read. You can fill in what it is yourself.');
  }
}

export function citeFrom(html: string, url: URL): Cite {
  const { said, title } = headOf(html);
  const first = (...names: string[]) => names.map((name) => said.get(name)).find(Boolean) ?? '';
  const author = first('author', 'article:author', 'twitter:creator');
  const isAddress = /^https?:\/\//i.test(author) && URL.canParse(author);
  return {
    url: url.href,
    name: first('og:title', 'twitter:title') || title,
    author: isAddress ? '' : author,
    authorUrl: isAddress ? author : '',
    site: first('og:site_name') || url.hostname.replace(/^www\./, ''),
    published: first('article:published_time', 'date'),
    text: shortened(first('og:description', 'description', 'twitter:description')),
  };
}

/** What the `meta` tags of a page say, and its title. */
function headOf(html: string): { said: Map<string, string>; title: string } {
  const said = new Map<string, string>();
  let title: string | undefined;
  let isInTitle = false;
  new Parser({
    onopentag(tag, { name, property, content }) {
      isInTitle = tag === 'title' && title === undefined;
      const key = (property ?? name)?.toLowerCase();
      if (tag === 'meta' && key && content && !said.has(key)) said.set(key, oneLine(content));
    },
    ontext(text) {
      if (isInTitle) title = (title ?? '') + text;
    },
    onclosetag() {
      isInTitle = false;
    },
  }).end(html);
  return { said, title: oneLine(title ?? '') };
}

function shortened(text: string): string {
  if (text.length <= MAX_TEXT_LENGTH) return text;
  return `${text.slice(0, MAX_TEXT_LENGTH).replace(/\s+\S*$/, '')}…`;
}
