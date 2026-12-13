import { describe, expect, it } from 'vitest';

import { MAX_SOURCE_FIELD_LENGTH } from '../../src/parse/limits.ts';
import { boldFirstSentence } from '../../src/render/bold.ts';
import { markdownHtml } from '../../src/render/markdown.ts';

describe('markdown as HTML', () => {
  it.each([
    ['**Hi** *there*', '<p><strong>Hi</strong> <em>there</em></p>\n'],
    [
      '[a](https://a.example/x?y=1&z=2 "T")',
      '<p><a href="https://a.example/x?y=1&amp;z=2" title="T">a</a></p>\n',
    ],
    ['![i](https://a.example/i.png)', '<p><img src="https://a.example/i.png" alt="i" /></p>\n'],
    ['> a quote', '<blockquote>\n<p>a quote</p>\n</blockquote>\n'],
    ['- one\n- two', '<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n'],
    ['    code <b> & "q"', '<pre><code>code &lt;b&gt; &amp; "q"\n</code></pre>\n'],
    ['One\n\nTwo', '<p>One</p>\n<p>Two</p>\n'],
    ['[a][x]\n\n[x]: https://a.example/', '<p><a href="https://a.example/">a</a></p>\n'],
  ])('renders %j', (markdown, html) => {
    expect(markdownHtml(markdown)).toBe(html);
  });

  it('keeps the raw HTML a description may hold, and drops the rest', () => {
    expect(markdownHtml('An <i>italic</i> <script>alert(1)</script>')).toBe(
      '<p>An <i>italic</i> </p>\n',
    );
  });

  it('keeps a picture written as a tag, as micro.blog feeds write theirs', () => {
    const img =
      '<img src="https://cdn.uploads.micro.blog/1/2.png" width="600" height="337" alt="">';
    expect(markdownHtml(`A post.\n\n${img}`)).toBe(
      '<p>A post.</p>\n<img src="https://cdn.uploads.micro.blog/1/2.png" width="600" height="337" alt="" />',
    );
    expect(markdownHtml(`<img src="https://x.example/a.png" onerror="alert(1)" style="x">`)).toBe(
      '<img src="https://x.example/a.png" />',
    );
  });

  it.each([
    '[a](javascript:alert(1))',
    '[a](JaVaScRiPt:alert(1))',
    '[a](data:text/html,<script>alert(1)</script>)',
    '![a](javascript:alert(1))',
    '<javascript:alert(1)>',
  ])('makes no link or image of %j', (markdown) => {
    expect(markdownHtml(markdown)).not.toMatch(/<a|<img/);
  });

  it('makes no table, whose short rows would be filled out to its header’s width', () => {
    const table = `${'|a'.repeat(256)}|\n${'|-'.repeat(256)}|\n${'x\n'.repeat(256)}`;
    const html = markdownHtml(table);
    expect(html).not.toMatch(/<t(able|d|r)/);
    expect(html.length).toBeLessThan(2 * table.length);
  });

  it('renders a link reference each time it is used', () => {
    expect(markdownHtml('[a][x] and [b][x]\n\n[x]: https://a.example/ "T"')).toBe(
      '<p><a href="https://a.example/" title="T">a</a> and <a href="https://a.example/" title="T">b</a></p>\n',
    );
  });

  it.each([
    ['URL', `[x]: http://a.example/${'u'.repeat(2_000)}`],
    ['title', `[x]: http://a.example/ "${'t'.repeat(2_000)}"`],
  ])(
    'shows as written markdown that uses a reference’s long %s thousands of times',
    (_part, definition) => {
      const uses = '[x] ![a][x] '.repeat(5_000);
      const html = markdownHtml(`${definition}\n\n${uses}`);
      expect(html).toContain('[x] ![a][x] [x] ![a][x]');
      expect(html).not.toMatch(/<a|<img/);
      expect(html.length).toBeLessThan(MAX_SOURCE_FIELD_LENGTH);
    },
  );

  it.each([64, 512, 4_096, 32_768, MAX_SOURCE_FIELD_LENGTH])(
    'writes no more than a few times its input for %i characters of reference uses',
    (length) => {
      for (const share of [2, 8, 64]) {
        const definition = `[x]: http://a.example/${'u'.repeat(length / share)}`;
        const text = `${definition}\n\n${'[x] '.repeat((length - definition.length) / 4)}`;
        expect(markdownHtml(text).length).toBeLessThan(8 * text.length + 2_048);
      }
    },
  );

  it('stops nesting at a hundred levels', () => {
    const html = markdownHtml(`${'> '.repeat(5_000)}deep`);
    expect(html.match(/<blockquote>/g)).toHaveLength(100);
  });
});

describe('the first sentence in bold', () => {
  it.each([
    ['One. Two.', '<b>One.</b> Two.'],
    ['<p>One. Two.</p>', '<p><b>One.</b> Two.</p>'],
    ['Only one sentence', '<b>Only one sentence</b>'],
    ['<p>Ends the paragraph.</p><p>Next.</p>', '<p><b>Ends the paragraph.</b></p><p>Next.</p>'],
    ['Version 1.2 is out. Get it.', '<b>Version 1.2 is out.</b> Get it.'],
    [
      'See <a href="https://a.example/a.b">this. page</a> now. More.',
      '<b>See </b><a href="https://a.example/a.b"><b>this.</b> page</a> now. More.',
    ],
    ['<p> </p><p>One. Two.</p>', '<p> </p><p><b>One.</b> Two.</p>'],
    ['<img src="https://a.example/i.png">', '<img src="https://a.example/i.png">'],
    ['', ''],
  ])('makes %j into %j', (html, bold) => {
    expect(boldFirstSentence(html)).toBe(bold);
  });
});
