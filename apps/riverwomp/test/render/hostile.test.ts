import { describe, expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import { renderItem } from '../../src/render/item-body.ts';
import type { OutlineNode, ParsedItem } from '../../src/types.ts';
import { outsideAllowlist, scriptVectors } from '../support/source-feed.ts';

/**
 * Markdown that put a script vector in the body riverviewer.js built, by the class of
 * trick. River's renderer has to make a harmless body of every one.
 */
const HOSTILE_MARKDOWN: Record<string, string[]> = {
  'raw HTML and link schemes': [
    '<script>alert(1)</script>',
    '<img src="https://x.example/a.png" onerror="alert(1)">',
    '<a href="javascript:alert(1)">a</a>',
    '<iframe src="https://x.example/"></iframe>',
    '<svg><a xlink:href="javascript:alert(1)">a</a></svg>',
    '[a](javascript://%0aalert(1))',
    '[a](JaVaScRiPt://%0aalert(1) "title")',
    '[a](<javascript://%0aalert(1)>)',
    '[a](jav&#97;script://%0aalert(1))',
    '[a](\u0001javascript://%0aalert(1))',
    '[a](java\tscript://%0aalert(1))',
    '![a] (javascript:alert(1))',
    '![a]\r\n(javascript:alert(1))',
    '![a](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
    '[a](data:text/html,<script>alert(1)</script>)',
    '[a](vbscript:msgbox(1))',
    '[a][x]\n\n[x]:\n  javascript://%0aalert(1)',
    '<javascript:alert(1)>',
    '<img alt="[a](onerror=alert(1)//)" src="https://x.example/a.png">',
    '<a href="https://x.example/" title="[a](onerror=alert(1)//)">a</a>',
  ],
  'a quote in an image or link URL': [
    `![a](https://x.invalid/404"/onerror=document.title='PWN-C'//)`,
    `![a][x]\n\n[x]: https://x.invalid/404"/onerror=document.title='PWN-Cref'//`,
    `[a](https://x.invalid/404"/onmouseover=document.title='PWN'//)`,
    '[a](http://x "t" onmouseover="alert(1)")',
    '![a"onerror="alert(1)](http://x/y)',
    '[a](https://x.example/ "t\\" onmouseover=\\"alert(1)")',
  ],
  'an image or link nested in a URL': [
    `![a][x]\n\n[x]: ![b](http://x.invalid/onerror=document.title='PWN-D1'//)`,
    `![a][x]\n\n[x]: [b](http://x.invalid/onerror=document.title='P'//)`,
    `![a](http://x.invalid/[b])\n\n[b]: http://y.invalid/onerror=alert//`,
    `![a](![b](http://x.invalid/onerror=document.title='PWN-D2'//))`,
    `![[b](http://x.invalid/q)](http://x.invalid/onerror=document.title='PWN-D4'//)`,
    `[![a](http://x.invalid/1)](http://x.invalid/onerror=document.title='PWN-D5'//)`,
    `![a](http://x.invalid/<http://y.invalid/onerror=document.title='PWN-D6'//>)`,
  ],
  'a code span or a block split across a tag boundary': [
    '<img src="https://x.invalid/404" alt="`"> onerror=document.title=\'PWN\'// `',
    '<a href="https://x.example/" title="`"> onmouseover=alert(1)// `x</a>',
    'x<div title="`">k</div> onmouseover=alert(1)// \n`',
    `<img src="https://x.invalid/404" alt="\n\n\t"> onerror=document.title='PWN-B'// `,
    `hello\n\n<div><img src="https://x.example/a" title='\n</div>`,
  ],
  'a javascript: image source on an indented line': [
    '* ![a]\n  (javascript:alert(1))',
    '> ![a]\n> (javascript:alert(1))',
  ],
  'input that took the old converter minutes': [
    '[a]('.repeat(60_000),
    '`'.repeat(250_000),
    '<a'.repeat(125_000),
    '<b>'.repeat(80_000),
    Array.from({ length: 15_000 }, (_, n) => `<p><b title=${n}>`).join(''),
  ],
};
const ALL_HOSTILE_MARKDOWN = Object.values(HOSTILE_MARKDOWN).flat();

const HOSTILE_NODES: Record<string, OutlineNode> = {
  'a javascript: permalink': { text: 't', permalink: 'javascript:alert(1)' },
  'a javascript: image': { text: 't', image: 'javascript:alert(1)' },
  'a javascript: image link': {
    text: 't',
    image: 'https://x.example/a.png',
    imagelink: 'javascript:alert(1)',
  },
  'a data: inline image': { text: 't', inlineimage: 'data:text/html,<script>1</script>' },
  'a quote in an image URL': {
    text: 't',
    image: 'https://x.example/a" onerror="alert(1)',
  },
  'a quote in a permalink': {
    text: 't',
    permalink: 'https://x.example/"onmouseover="alert(1)',
  },
  'markup in a permalink': {
    text: 't',
    permalink: 'https://x.example/"><script>alert(1)</script>',
  },
  'a quote in a flag': { text: 't', collapse: 'true" onmouseover="alert(1)' },
  'markup in a type': { text: 't', type: '"><script>alert(1)</script>' },
  'a handler in its text': { text: '<img src="https://x.example/a" onerror="alert(1)">' },
  'a script in its text': { text: 'a<script>alert(1)</script>b' },
  'an unclosed tag in its text': { text: '<a href="https://x.example/" title="' },
  'a style in its text': { text: '<p style="position:fixed">Hi</p>' },
  'an inline image URL read as markdown': {
    text: 'a',
    type: 'markdown',
    inlineimage: 'https://x.example/[a](onerror=alert(1)//)',
  },
  'a backtick pair across the inline image and the text': {
    text: ' onerror=alert(1)// `',
    type: 'markdown',
    inlineimage: 'https://x.example/a?`',
  },
};

/** An item's link, which a titleless body ends with. The parser lets through no worse. */
const LINKS = [undefined, 'https://x.example/post', "https://x.example/'onerror=alert(1)//"];
const TITLES = [undefined, 'A title'];

function expectHarmless(item: Omit<ParsedItem, 'guid'>): void {
  const body = renderItem({ guid: '1', ...item }).body;
  expect(scriptVectors(body)).toEqual([]);
  expect(outsideAllowlist(body)).toEqual([]);
}

describe.each(Object.entries(HOSTILE_MARKDOWN))('markdown with %s', (_class, cases) => {
  it.each(cases)('%j renders a harmless body, titled or not', (markdowntext) => {
    for (const title of TITLES)
      for (const link of LINKS) expectHarmless({ title, link, markdowntext });
  });

  it.each(cases)('%j renders a harmless body as the text of an outline', (text) => {
    const shapes: OutlineNode[] = [
      { text },
      { text, type: 'markdown' },
      { text: 'top', subs: [{ text }] },
      { text: 'top', type: 'markdown', subs: [{ text }] },
      { text: 'top', subs: [{ text, type: 'markdown' }] },
    ];
    for (const outline of shapes) expectHarmless({ outline });
  });
});

describe('a hostile outline node', () => {
  it.each(Object.entries(HOSTILE_NODES))('with %s renders a harmless body', (_name, node) => {
    expectHarmless({ outline: node });
    expectHarmless({ outline: { ...node, subs: [node] } });
    expectHarmless({ outline: { text: 'top', subs: [node, { text: 'after' }] } });
  });

  it('keeps its harmless neighbours whole', () => {
    const hostile = { text: 't', image: 'javascript:alert(1)' };
    const body = renderItem({
      guid: '1',
      outline: { text: 'top', subs: [hostile, { text: 'after' }] },
    }).body;
    expect(body).toContain('<li>t</li><li>after</li>');
  });

  it('cannot split a reference image across markdown nodes', () => {
    const subs = [{ text: '![a][x]' }, { text: '[x]: ![b](http://x.invalid/onerror=alert//)' }];
    expectHarmless({ outline: { text: 'top', type: 'markdown', subs } });
  });
});

describe('a hostile feed, parsed and rendered', () => {
  const xmlEscape = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const bodyOf = (fields: Record<string, string>, source = ''): string => {
    const elements = Object.entries(fields).map(
      ([name, value]) => `<${name}>${xmlEscape(value)}</${name}>`,
    );
    const feed = parseFeed(
      `<rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>t</title><item><guid>1</guid>${elements.join('')}${source}</item></channel></rss>`,
      { contentType: 'application/rss+xml', baseUrl: 'https://x.example/feed.xml' },
    );
    return renderItem(feed.items[0]!).body;
  };

  it.each([
    ['a script description', { title: 'T', description: '<script>alert(1)</script>Hi' }],
    ['a handler', { description: '<img src="x" onerror="alert(1)">Hi' }],
    ['a javascript: link', { title: 'T', link: 'javascript:alert(1)', description: 'Hi' }],
    ['a titleless javascript: link', { link: 'javascript:alert(1)', description: 'Hi' }],
    ['a quote in a link', { link: 'https://x.example/"onmouseover="alert(1)', description: 'Hi' }],
    ['markup in a title', { title: '<img src=x onerror=alert(1)>T', description: 'Hi' }],
    ['a style', { description: '<p style="position:fixed">Hi</p>' }],
    ['a tag left open', { description: 'Hi<a href="https://x.example/" title="' }],
  ])('shows the words of an item with %s, and nothing that runs', (_kind, fields) => {
    const body = bodyOf(fields);
    expect(scriptVectors(body)).toEqual([]);
    expect(outsideAllowlist(body)).toEqual([]);
    expect(body).toContain('Hi');
  });

  it.each(ALL_HOSTILE_MARKDOWN.filter((markdown) => markdown.length < 1_000))(
    'makes a harmless body of %j as source:markdown',
    (markdown) => {
      const body = bodyOf(
        { title: 'T' },
        `<source:markdown>${xmlEscape(markdown)}</source:markdown>`,
      );
      expect(scriptVectors(body)).toEqual([]);
      expect(outsideAllowlist(body)).toEqual([]);
    },
  );
});
