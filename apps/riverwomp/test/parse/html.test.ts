import { describe, expect, it } from 'vitest';

import { decodeXml } from '../../src/parse/html.ts';

describe('decodeXml', () => {
  it('leaves a reference to an unknown entity as written, whatever its name', () => {
    expect(decodeXml('&constructor; &toString; &hasOwnProperty;')).toBe(
      '&constructor; &toString; &hasOwnProperty;',
    );
  });

  it('decodes character references outside CDATA', () => {
    expect(decodeXml('&lt;b&gt; &amp; &quot;q&quot; &apos;a&apos; &#8217; &#x2019;')).toBe(
      '<b> & "q" \'a\' ’ ’',
    );
  });

  it('leaves an unknown or malformed reference as written', () => {
    expect(decodeXml('&nbsp; &#0; &#x110000; & &;')).toBe('&nbsp; &#0; &#x110000; & &;');
  });

  it('unwraps CDATA sections without decoding inside them', () => {
    expect(decodeXml('a &amp; <![CDATA[<p>&amp;</p>]]> &lt; <![CDATA[x]]>')).toBe(
      'a & <p>&amp;</p> < x',
    );
  });

  it('ends a CDATA section at the first terminator', () => {
    expect(decodeXml('<![CDATA[a<![CDATA[b]]>&amp;]]>')).toBe('a<![CDATA[b&]]>');
  });

  it('keeps an unterminated CDATA opener as text and still decodes after it', () => {
    expect(decodeXml('<![CDATA[x]]><![CDATA[ &amp; <![CDATA[')).toBe('x<![CDATA[ & <![CDATA[');
  });

  // A search for the terminator from each opener would take minutes.
  it('leaves unterminated CDATA openers as they are, in one pass', () => {
    const hostile = '<!--<![CDATA[-->'.repeat(1_000_000 / 16);
    expect(decodeXml(hostile)).toBe(hostile);
  });
});
