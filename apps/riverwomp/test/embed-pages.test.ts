import { readFileSync } from 'node:fs';
import { defaultTreeAdapter, parse, parseFragment } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { describe, expect, it } from 'vitest';

import { LOCAL_OWNER } from '../src/owner.ts';
import { openConfig } from './support/config.ts';
import { seed, setup } from './support/http-app.ts';
import manifest from '../package.json' with { type: 'json' };

type Node = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

/** An OPML URL with every character that markup must escape. */
const AWKWARD = 'https://example.com/list.opml?a=1&b="2"&c=<3>';
const EMBED = '/r/local/awkward/embed';

function appWithAwkwardRiver(config = openConfig({})) {
  const store = seed();
  store.rivers.create(LOCAL_OWNER, {
    opmlUrl: AWKWARD,
    slug: 'awkward',
    title: 'Awkward',
    description: null,
    isPrivate: false,
  });
  return setup({ store, config }).app;
}

function elements(node: Node): Element[] {
  const children = 'childNodes' in node ? node.childNodes : [];
  const here = defaultTreeAdapter.isElementNode(node) ? [node] : [];
  return [...here, ...children.flatMap((child) => elements(child))];
}

const attribute = (element: Element | undefined, name: string) =>
  element?.attrs.find((attr) => attr.name === name)?.value;

function textOf(node: Node): string {
  if (defaultTreeAdapter.isTextNode(node)) return node.value;
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : '';
}

const tagged = (page: string, names: RegExp) =>
  elements(parse(page)).filter((element) => names.test(element.tagName));

/** The text of each code block on the page, as a reader copies it. */
const codeBlocks = (page: string) => tagged(page, /^code$/).map(textOf);

/** What a site gets when it pastes the snippet into its page. */
function pasted(snippet: string) {
  const found = elements(parseFragment(snippet));
  const tag = (name: string) => found.find((element) => element.tagName === name);
  return {
    stylesheet: attribute(tag('link'), 'href'),
    module: attribute(tag('script'), 'src'),
    blogroll: attribute(tag('river-blogroll'), 'opml'),
    river: attribute(tag('river-river'), 'opml'),
  };
}

const scripts = (page: string) => [...page.matchAll(/<script[^>]*>/g)].map(([tag]) => tag);

describe('a river’s embed tab', () => {
  it('gives a blogroll snippet and a river snippet for exactly this river’s list', async () => {
    const res = await appWithAwkwardRiver().request(EMBED);
    expect(res.status).toBe(200);
    const [blogroll, river] = codeBlocks(await res.text()).map(pasted);
    expect(blogroll).toEqual({
      stylesheet: 'http://localhost/static/client/river.css',
      module: 'http://localhost/static/client/river-blogroll.js',
      blogroll: AWKWARD,
      river: undefined,
    });
    expect(river).toEqual({
      stylesheet: 'http://localhost/static/client/river.css',
      module: 'http://localhost/static/client/river-river.js',
      blogroll: undefined,
      river: AWKWARD,
    });
  });

  it('points the snippets at APP_URL', async () => {
    const app = appWithAwkwardRiver(openConfig({ APP_URL: 'https://public.example' }));
    const snippets = codeBlocks(await (await app.request(EMBED)).text()).map(pasted);
    expect(snippets.map((snippet) => snippet.module)).toEqual([
      'https://public.example/static/client/river-blogroll.js',
      'https://public.example/static/client/river-river.js',
    ]);
  });

  it('marks Embed as the current tab', async () => {
    const page = await (await setup().app.request('/r/local/example/embed')).text();
    expect(page).toContain('href="/r/local/example/embed" aria-current="page">Embed</a>');
    expect(page).not.toContain('href="/r/local/example/" aria-current');
    expect(page).toContain('href="/embed"');
  });

  it('runs only RiverWomp’s own scripts, which its policy allows', async () => {
    const res = await setup().app.request('/r/local/example/embed');
    expect(scripts(await res.text())).toEqual([
      `<script type="module" src="/assets/copy-code.js?v=${manifest.version}">`,
      `<script type="module" src="/assets/app-menu.js?v=${manifest.version}">`,
    ]);
    const policy = res.headers.get('content-security-policy') ?? '';
    expect(policy.split('; ')).toContain("script-src 'self'");
    expect(policy).not.toContain('unsafe-inline');
  });

  it('answers 404 for a river that is not there', async () => {
    const res = await setup().app.request('/r/local/nope/embed');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('There is no river here.');
  });
});

describe('the embedding guide', () => {
  const guide = readFileSync(new URL('../docs/EMBED.md', import.meta.url), 'utf8');

  it('shows every heading of docs/EMBED.md', async () => {
    const res = await setup().app.request('/embed');
    expect(res.status).toBe(200);
    const page = await res.text();
    const headings = [...guide.matchAll(/^#+ (.+)$/gm)].map(([, heading]) => heading ?? '');
    expect(headings.length).toBeGreaterThan(5);
    const shown = tagged(page, /^h[1-6]$/).map(textOf);
    expect(shown).toEqual(headings.map((heading) => heading.replaceAll('`', '')));
  });

  it('shows the examples as code to copy, under the copy script', async () => {
    const res = await setup().app.request('/embed');
    const page = await res.text();
    expect(codeBlocks(page).join()).toContain('<river-blogroll');
    expect(page).toContain('data-copyable');
    expect(scripts(page)).toContain(
      `<script type="module" src="/assets/copy-code.js?v=${manifest.version}">`,
    );
    expect(res.headers.get('content-security-policy')?.split('; ')).toContain("script-src 'self'");
  });
});
