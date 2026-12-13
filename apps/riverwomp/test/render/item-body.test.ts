import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import { type BodySource, MAX_BODY_LENGTH, renderItem } from '../../src/render/item-body.ts';
import type { OutlineNode } from '../../src/types.ts';
import { outsideAllowlist, scriptVectors } from '../support/source-feed.ts';

describe('the body of an item with a title', () => {
  it('is riverviewer.js’s titled frame, the title linked in a new tab', () => {
    const item = {
      guid: 'g',
      title: 'Hi &amp; bye',
      link: 'https://a.example/1?a=1&b=2',
    };
    expect(renderItem({ ...item, description: '<p>One. Two.</p>' }).body).toBe(
      '<div class="divTitledItem"><div class="divTitle"><a href="https://a.example/1?a=1&amp;b=2" target="_blank">Hi &amp; bye</a></div>' +
        '<div class="divTitledItemBody"><p>One. Two.</p></div></div>',
    );
  });

  it('has a plain title when the item has no link, and an empty text without a description', () => {
    expect(renderItem({ guid: 'g', title: 'T' }).body).toBe(
      '<div class="divTitledItem"><div class="divTitle">T</div><div class="divTitledItemBody"></div></div>',
    );
  });

  it('shows markdown in place of the description, in the class a page styles it by', () => {
    const body = renderItem({
      guid: 'g',
      title: 'T',
      description: 'Not shown',
      markdowntext: '# Head\n\n*em* [x](https://x.example/)',
    }).body;
    expect(body).toBe(
      '<div class="divTitledItem"><div class="divTitle">T</div><div class="divTitledItemBody">' +
        '<div class="divMarkdownGeneratedText"><h1>Head</h1>\n<p><em>em</em> <a href="https://x.example/">x</a></p>\n</div></div></div>',
    );
  });
});

describe('a relative URL in a source field', () => {
  const link = 'https://c.example/posts/1';
  const a = '<a href="/about">About</a>';
  const md = '[About](/about)';
  const fields: [string, Partial<BodySource>][] = [
    ['markdown', { markdowntext: md }],
    ['an outline node', { outline: { text: a } }],
    ['an outline title', { outline: { text: a, subs: [{ text: 'Sub' }] } }],
    ['an outline sub', { outline: { text: 'T', subs: [{ text: a }] } }],
    ['a nested sub', { outline: { text: 'T', subs: [{ text: 'S', subs: [{ text: a }] }] } }],
    ['a markdown node', { outline: { text: md, type: 'markdown' } }],
    ['markdown subs', { outline: { text: 'T', type: 'markdown', subs: [{ text: md }] } }],
  ];

  it.each(fields)('in %s resolves against the item’s link', (_, field) => {
    const body = renderItem({ guid: 'g', link, ...field }).body;
    expect(body).toContain('href="https://c.example/about"');
  });
});

describe('a relative URL in an outline attribute', () => {
  const link = 'https://c.example/posts/1';
  const attrs: [string, string, string][] = [
    ['permalink', 'permalink', 'href="https://c.example/p/2"'],
    ['inlineimage', 'inlineimage', 'src="https://c.example/p/2"'],
    ['image', 'image', 'src="https://c.example/p/2"'],
    ['imagelink', 'imagelink', 'href="https://c.example/p/2"'],
  ];

  it.each(attrs)('%s resolves against the item’s link', (_, name, written) => {
    const node = { text: 'T', image: '/i.png', [name]: '/p/2' };
    const body = renderItem({
      guid: 'g',
      link,
      outline: { text: 'Top', subs: [node] },
    }).body;
    expect(body).toContain(written);
  });
});

describe('the body of an item with no title', () => {
  it('bolds the first sentence and ends with the linked site’s name', () => {
    const link = 'https://www.b.example/post';
    expect(renderItem({ guid: 'g', link, description: 'One. Two.' }).body).toBe(
      '<div class="divSingularItem"><b>One.</b> Two. <a class="aLink" href="https://www.b.example/post">b.example</a></div>',
    );
  });

  it('names no site when the link is only the item’s guid', () => {
    const link = 'https://b.example/post';
    expect(renderItem({ guid: link, link, description: 'One. Two.' }).body).toBe(
      '<div class="divSingularItem"><b>One.</b> Two.</div>',
    );
  });

  it('bolds the first sentence of markdown as rendered', () => {
    expect(renderItem({ guid: 'g', markdowntext: 'First *one*. Then **more**.' }).body).toBe(
      '<div class="divSingularItem"><div class="divMarkdownGeneratedText">' +
        '<p><b>First </b><em><b>one</b></em><b>.</b> Then <strong>more</strong>.</p>\n</div></div>',
    );
  });
});

describe('the body of an item with an outline', () => {
  it('is the outline, whatever title, description and markdown the item has', () => {
    const outline = { text: 'Top', subs: [{ text: 'Sub' }] };
    const body = renderItem({
      guid: 'g',
      title: 'The title',
      description: 'The description',
      markdowntext: 'The markdown',
      outline,
    }).body;
    expect(body).toBe(
      '<div class="divTitledItem"><div class="divTitle"><span class="spTitleLink">Top</span></div>' +
        '<ul class="ulLevel0"><li>Sub</li></ul></div>',
    );
  });
});

describe('a body longer than River stores', () => {
  const words = 'Long words. '.repeat(12_000);

  it('is the item’s title and the start of its text, with no markup', () => {
    const body = renderItem({
      guid: 'g',
      title: 'T',
      description: `<p>${words}</p>`,
    }).body;
    expect(body).toMatch(
      /^<div class="divTitledItem"><div class="divTitle">T<\/div><div class="divTitledItemBody">Long words\. Long/,
    );
    expect(body).not.toContain('<p>');
    expect(body.length).toBeLessThan(MAX_BODY_LENGTH);
  });

  it('is text for markdown that renders too long, and for a titleless item', () => {
    const body = renderItem({
      guid: 'g',
      description: 'Short.',
      markdowntext: words,
    }).body;
    expect(body).toBe('<div class="divSingularItem">Short.</div>');
  });

  it('stays markup up to the limit', () => {
    const description = 'x'.repeat(MAX_BODY_LENGTH - 200);
    const body = renderItem({ guid: 'g', title: 'T', description }).body;
    expect(body).toContain(`<div class="divTitledItemBody">${description}</div>`);
  });
});

describe('Scripting News, a feed of outlines and markdown', () => {
  const xml = readFileSync(
    new URL('../fixtures/scripting-drummer-rss.xml', import.meta.url),
    'utf8',
  );
  const { items } = parseFeed(xml, {
    contentType: 'application/rss+xml',
    baseUrl: 'http://scripting.com/rss.xml',
  });
  const text = (markup: string): string =>
    markup
      .replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot);/g, (_, name: string) => ENTITIES[name]!)
      .replace(/\s+/g, ' ')
      .trim();
  const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };
  const nodes = (node: OutlineNode): OutlineNode[] => [node, ...(node.subs ?? []).flatMap(nodes)];

  it('shows the text of every node of every post', () => {
    expect(items).toHaveLength(46);
    for (const item of items) {
      const shown = text(renderItem(item).body);
      for (const node of nodes(item.outline!)) expect(shown).toContain(text(node.text as string));
    }
  });

  it('renders titled posts as lists and single paragraphs in the titleless frame', () => {
    const bodies = items.map((item) => renderItem(item).body);
    const titled = bodies.filter((body) => body.startsWith('<div class="divTitledItem">'));
    const single = bodies.filter((body) => body.startsWith('<div class="divSingularItem">'));
    expect(titled.length + single.length).toBe(46);
    expect(titled.length).toBe(items.filter((item) => item.outline?.subs).length);
    for (const body of titled) expect(body).toContain('<ul class="ulLevel0">');
    for (const body of single) expect(body).toContain('<b>');
  });

  it('holds nothing outside the allowlist', () => {
    for (const item of items) {
      const body = renderItem(item).body;
      expect(outsideAllowlist(body)).toEqual([]);
      expect(scriptVectors(body)).toEqual([]);
    }
  });
});
