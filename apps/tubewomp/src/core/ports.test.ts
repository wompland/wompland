import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canConnect } from './ports.ts';

describe('canConnect, the edge rule', () => {
  it('connects ports of the same format and list flag', () => {
    assert.equal(
      canConnect({ format: 'html', list: false }, { format: 'html', list: false }),
      true,
    );
    assert.equal(canConnect({ format: 'url', list: true }, { format: 'url', list: true }), true);
  });

  it('connects a descendant format to its ancestor', () => {
    for (const format of ['rss2', 'atom', 'opml'] as const) {
      assert.equal(
        canConnect({ format, list: false }, { format: 'xml', list: false }),
        true,
        format,
      );
    }
  });

  it('refuses an ancestor format where a descendant is expected', () => {
    assert.equal(
      canConnect({ format: 'xml', list: false }, { format: 'rss2', list: false }),
      false,
    );
  });

  it('refuses unrelated formats', () => {
    assert.equal(
      canConnect({ format: 'html', list: false }, { format: 'xml', list: false }),
      false,
    );
    assert.equal(
      canConnect({ format: 'rss2', list: false }, { format: 'atom', list: false }),
      false,
    );
  });

  it('refuses a list where one value is expected, and the reverse', () => {
    assert.equal(canConnect({ format: 'url', list: true }, { format: 'url', list: false }), false);
    assert.equal(canConnect({ format: 'url', list: false }, { format: 'url', list: true }), false);
  });

  it('lets a publish input take one value of any format, but not a list', () => {
    assert.equal(canConnect({ format: 'opml', list: false }, { format: 'any', list: false }), true);
    assert.equal(canConnect({ format: 'url', list: true }, { format: 'any', list: false }), false);
  });
});
