import { describe, expect, it } from 'vitest';

import { plainText } from '../../public/client/text.js';

describe('plainText', () => {
  it.each([
    ['uppercase names HTML also accepts', 'Tom &AMP; Jerry &LT;3', 'Tom & Jerry <3'],
    ['a lone surrogate, which is no character', 'a&#xD800;b &#55296;', 'a\ufffdb \ufffd'],
    ['a reference decoded once, never twice', '&amp;lt;b&amp;gt;', '&lt;b&gt;'],
  ])('decodes %s', (_what, html, text) => {
    expect(plainText(html)).toBe(text);
  });
});
