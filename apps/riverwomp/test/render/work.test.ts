import { describe, expect, it } from 'vitest';

import { MAX_SOURCE_FIELD_LENGTH } from '../../src/parse/limits.ts';
import { renderItem } from '../../src/render/item-body.ts';

const fill = (unit: string, length: number): string =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
const growing = (line: (n: number) => string, length: number): string => {
  let text = '';
  for (let n = 0; text.length < length; n++) text += line(n);
  return text.slice(0, length);
};

/**
 * Markdown that has made a markdown parser take time that grows faster than its
 * input: cmark's pathological tests, and the shapes behind fixes to other parsers.
 * Each makes `length` characters of its shape.
 */
const SHAPES: Record<string, (length: number) => string> = {
  'nested strong and emphasis': (n) => `${fill('*a **a ', n / 2)}b${fill(' a** a*', n / 2)}`,
  'emphasis closers': (n) => fill('a_ ', n),
  'emphasis openers': (n) => fill('_a ', n),
  'underscored words': (n) => fill('_a_', n),
  'link closers': (n) => fill('a]', n),
  'link openers': (n) => fill('[a', n),
  'mismatched openers and closers': (n) => fill('*a_ ', n),
  'link openers and emphasis closers': (n) => fill('[ a_', n),
  'brackets and parentheses': (n) => fill('[ (](', n),
  'nested brackets': (n) => `${fill('[', n / 2)}a${fill(']', n / 2)}`,
  'nested images': (n) => fill('![', n / 2) + fill('](a)', n / 2),
  'nested block quotes': (n) => `${fill('> ', n)}a`,
  'deeply nested lists': (n) => growing((depth) => `${'  '.repeat(depth)}* a\n`, n),
  'blank lines in nested lists': (n) => `${fill('- ', n / 2)}x${fill('\n', n / 2)}`,
  'backtick runs of every length': (n) => growing((run) => `e${'`'.repeat(run + 1)}`, n),
  'backticks alone': (n) => fill('`', n),
  'unclosed links': (n) => fill('[a](', n),
  'unclosed links in angle brackets': (n) => fill('[a](<b', n),
  'unclosed link titles': (n) => fill('[a](b "', n),
  'unclosed comments': (n) => `</${fill('<!--', n)}`,
  'reference definitions': (n) => growing((ref) => `[${ref}]: u\n`, n),
  'references to nothing': (n) => growing((ref) => `[${ref}] `, n),
  'open tags': (n) => fill('<a ', n),
  'unclosed formatting in every paragraph': (n) => growing((count) => `<p><b title=${count}>`, n),
  'unclosed autolinks': (n) => fill('<http://a', n),
  entities: (n) => fill('&a', n),
  'table pipes': (n) => `${fill('|a', n / 2)}\n${fill('|-', n / 2)}`,
  'tables of short rows': (n) =>
    fill(`${'|a'.repeat(64)}|\n${'|-'.repeat(64)}|\n${'x\n'.repeat(64)}\n`, n),
  'uses of one long link reference': (n) =>
    `[x]: http://a.example/${'u'.repeat(n / 8)} "${'t'.repeat(n / 8)}"\n\n${fill('[x] ![a][x] ', (n * 3) / 4)}`,
  'one long setext heading': (n) => `${fill('a\n', n)}===`,
  'indented blank lines': (n) => fill(`${' '.repeat(100)}\n`, n),
  backslashes: (n) => fill('\\', n),
  stars: (n) => fill('*', n),
  'list items': (n) => fill('- a\n', n),
  links: (n) => fill('[a](http://b) ', n),
};

/**
 * How many times `work` reads a character by its place in a string, which is how the
 * markdown parser and the sanitizer's HTML parser both scan their input. A count,
 * where a clock would also measure the machine.
 */
function scans(work: () => void): number {
  const charCodeAt = String.prototype.charCodeAt;
  let count = 0;
  String.prototype.charCodeAt = function (this: string, index: number) {
    count += 1;
    return charCodeAt.call(this, index);
  };
  try {
    work();
  } finally {
    String.prototype.charCodeAt = charCodeAt;
  }
  return count;
}

describe('the work of rendering markdown', () => {
  const LENGTH = 8 * 1024;
  /** Twice the input may take a little over twice the work. Four times would be a quadratic parser. */
  const GROWTH = 2.5;
  /** Most scans of one character that any shape needs. */
  const SCANS_PER_CHARACTER = 400;

  it.each(Object.keys(SHAPES))('grows in step with %s', (shape) => {
    const render = (length: number) => () =>
      void renderItem({ guid: '1', title: 'T', markdowntext: SHAPES[shape]!(length) });
    const once = scans(render(LENGTH));
    const twice = scans(render(2 * LENGTH));
    expect(once).toBeGreaterThan(LENGTH / 2);
    expect(twice / once).toBeLessThan(GROWTH);
    expect(twice).toBeLessThan(2 * LENGTH * SCANS_PER_CHARACTER);
  });

  it.each(Object.keys(SHAPES))(
    'grows in step with %s as the text of an outline’s nodes',
    (shape) => {
      const render = (length: number) => () => {
        const text = SHAPES[shape]!(length / 2);
        const subs = [{ text }, { text, type: 'markdown' }];
        renderItem({ guid: '1', outline: { text: 'Top', subs } });
      };
      expect(scans(render(2 * LENGTH)) / scans(render(LENGTH))).toBeLessThan(GROWTH);
    },
  );

  it('is bounded for the longest field the parser keeps', () => {
    const count = scans(
      () =>
        void renderItem({
          guid: '1',
          markdowntext: SHAPES['link openers']!(MAX_SOURCE_FIELD_LENGTH),
        }),
    );
    expect(count).toBeLessThan(MAX_SOURCE_FIELD_LENGTH * SCANS_PER_CHARACTER);
  });
});
