import { describe, expect, it } from 'vitest';

import { outlineBody } from '../../src/render/outline.ts';

const PERMALINK = (url: string) =>
  `<span class="spPermaLink"><a href="${url}" title="Direct link to this item.">#</a></span>`;

describe('an outline with no subs', () => {
  it('is one paragraph in the titleless frame, its first sentence bold', () => {
    expect(outlineBody({ text: 'One <i>fine</i> day. Two.' })).toBe(
      '<div class="divSingularItem"><b>One </b><i><b>fine</b></i><b> day.</b> Two.</div>',
    );
  });

  it('ends with a # link to its permalink', () => {
    const permalink = 'http://scripting.com/2026/11/13.html#a214748';
    expect(outlineBody({ text: 'One. Two.', permalink })).toBe(
      `<div class="divSingularItem"><b>One.</b> Two.${PERMALINK(permalink)}</div>`,
    );
  });

  it('writes the & of a URL as &amp;, as the rest of a body does', () => {
    const body = outlineBody({
      text: 'One.',
      permalink: 'https://a.example/?a=1&b=2',
      image: 'https://a.example/i.png?w=1&h=2',
      imagelink: 'https://a.example/?c=3&d=4',
      inlineimage: 'https://a.example/j.png?e=5&f=6',
    });
    expect(body.match(/(?:href|src)="[^"]*"/g)).toEqual([
      'href="https://a.example/?c=3&amp;d=4"',
      'src="https://a.example/i.png?w=1&amp;h=2"',
      'src="https://a.example/j.png?e=5&amp;f=6"',
      'href="https://a.example/?a=1&amp;b=2"',
    ]);
  });
});

describe('an outline with subs', () => {
  it('is a title linked to its permalink over a list of its subs', () => {
    const outline = {
      text: 'Top',
      permalink: 'https://a.example/1',
      subs: [
        { text: 'A <b>bold</b> line', permalink: 'https://a.example/1#a' },
        { text: 'Second' },
      ],
    };
    expect(outlineBody(outline)).toBe(
      '<div class="divTitledItem"><div class="divTitle">' +
        `<a href="https://a.example/1"><span class="spTitleLink">Top</span></a>${PERMALINK('https://a.example/1')}</div>` +
        `<ul class="ulLevel0"><li>A <b>bold</b> line${PERMALINK('https://a.example/1#a')}</li><li>Second</li></ul></div>`,
    );
  });

  it('nests each level’s list after its item, numbered by depth, as oldschoolrender.js does', () => {
    const outline = {
      text: 'Top',
      subs: [
        { text: 'One', subs: [{ text: 'Deep', subs: [{ text: 'Deeper' }] }] },
        { text: 'Two' },
      ],
    };
    expect(outlineBody(outline)).toContain(
      '<ul class="ulLevel0"><li>One</li><ul class="ulLevel1"><li>Deep</li>' +
        '<ul class="ulLevel2"><li>Deeper</li></ul></ul><li>Two</li></ul>',
    );
  });

  it.each([
    [{ flnumberedsubs: 'true' }, 'ulLevel0 ulNumberedSubs'],
    [{ flbulletedsubs: 'TRUE' }, 'ulLevel0 ulBulletedSubs'],
    [{ flcodesubs: '1' }, 'ulLevel0 ulCodeSubs'],
    [{ flnumberedsubs: 'true', flbulletedsubs: 'true' }, 'ulLevel0 ulNumberedSubs'],
    [{ flnumberedsubs: 'false', collapse: 'true' }, 'ulLevel0 ulCollapsed'],
    [{ flbulletedsubs: 'true', collapse: 'true' }, 'ulLevel0 ulBulletedSubs ulCollapsed'],
  ])('gives the list of a parent with %j the class "%s"', (flags, classes) => {
    const outline = { text: 'Top', ...flags, subs: [{ text: 'Sub' }] };
    expect(outlineBody(outline)).toContain(`<ul class="${classes}"><li>Sub</li></ul>`);
  });

  it('leaves out a comment and everything under it', () => {
    const outline = {
      text: 'Top',
      subs: [
        { text: 'Shown' },
        { text: 'A comment', iscomment: 'true', subs: [{ text: 'Under it' }] },
        { text: 'Not one', iscomment: 'false' },
      ],
    };
    expect(outlineBody(outline)).toContain(
      '<ul class="ulLevel0"><li>Shown</li><li>Not one</li></ul>',
    );
  });
});

describe('an outline node’s pictures', () => {
  it('floats its image, in the class the river’s CSS floats, linked when it has an image link', () => {
    const image = 'https://a.example/p.png';
    const plain = outlineBody({ text: 'Top', subs: [{ text: 'Pic', image }] });
    expect(plain).toContain(`<li><img class="imgRightMargin" src="${image}">Pic</li>`);
    expect(plain).not.toContain('style=');
    const imagelink = 'https://a.example/';
    expect(outlineBody({ text: 'Top', subs: [{ text: 'Pic', image, imagelink }] })).toContain(
      `<li><a class="anchorRightMargin" href="${imagelink}"><img class="imgRightMargin" src="${image}"></a>Pic</li>`,
    );
  });

  it('boxes an inline image over its text', () => {
    const inlineimage = 'https://imgs.example/happySkiers.png';
    expect(outlineBody({ text: 'Top', subs: [{ text: 'Caption', inlineimage }] })).toContain(
      `<li><div class="divInlineImage"><div><img class="imgInline" src="${inlineimage}"></div>Caption</div></li>`,
    );
  });

  it.each(['image', 'imagelink', 'inlineimage', 'permalink'])(
    'leaves out an %s that is no http(s) URL',
    (attribute) => {
      const image = 'https://a.example/p.png';
      for (const url of ['javascript:alert(1)', 'data:text/html,x', 'not a url', '']) {
        const node = { text: 'Words', image, [attribute]: url };
        const body = outlineBody({ text: 'Top', subs: [node] });
        expect(body).not.toContain(url === '' ? '=""' : url);
        expect(body).toContain('Words');
      }
    },
  );
});

describe('markdown in an outline', () => {
  it('renders the text of a markdown node as markdown', () => {
    const outline = { text: 'Top', subs: [{ text: 'Some *em*', type: 'markdown' }] };
    expect(outlineBody(outline)).toContain(
      '<li><span class="spRenderedMarkdown"><p>Some <em>em</em></p>\n</span></li>',
    );
  });

  it('renders the subs of a markdown node as one document, a paragraph a node', () => {
    const outline = {
      text: 'Top',
      type: 'markdown',
      subs: [{ text: '# Head' }, { text: 'One', subs: [{ text: 'Under *one*' }] }],
    };
    expect(outlineBody(outline)).toContain(
      '<div class="divMarkdownText"><h1>Head</h1>\n<p>One</p>\n<p>Under <em>one</em></p>\n</div>',
    );
  });

  it('keeps the lines of single-spaced subs together', () => {
    const outline = {
      text: 'Top',
      type: 'markdown',
      flsinglespacemarkdown: 'true',
      subs: [{ text: '- a' }, { text: '- b' }],
    };
    expect(outlineBody(outline)).toContain(
      '<div class="divMarkdownText"><ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</div>',
    );
  });
});

describe('an outline’s text', () => {
  it('keeps the markup a description may hold and drops the rest', () => {
    const text =
      'A <a href="http://fargo.io/kim/">link</a>, <script>alert(1)</script><b onclick="x()">bold</b>';
    expect(outlineBody({ text: 'Top', subs: [{ text }] })).toContain(
      '<li>A <a href="http://fargo.io/kim/">link</a>, <b>bold</b></li>',
    );
  });

  it('cannot close the list it is in', () => {
    const outline = {
      text: 'Top',
      subs: [{ text: '</li></ul></div><p>out' }, { text: 'Next' }],
    };
    expect(outlineBody(outline)).toContain(
      '<ul class="ulLevel0"><li><p>out</p></li><li>Next</li></ul>',
    );
  });

  it('is empty for a node with no text', () => {
    expect(outlineBody({ subs: [{}] })).toBe(
      '<div class="divTitledItem"><div class="divTitle"><span class="spTitleLink"></span></div><ul class="ulLevel0"><li></li></ul></div>',
    );
  });
});
