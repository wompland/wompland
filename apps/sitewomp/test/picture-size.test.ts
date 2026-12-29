import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readSize, resized, writeSize } from '../src/client/editor/picture-size.ts';

describe('The size of a picture', () => {
  it('is at the end of its description', () => {
    assert.deepEqual(readSize('A kite|300'), { alt: 'A kite', width: 300, height: undefined });
    assert.deepEqual(readSize('A kite|300x200'), { alt: 'A kite', width: 300, height: 200 });
    assert.deepEqual(readSize('|300'), { alt: '', width: 300, height: undefined });
  });

  it('is not every number in a description', () => {
    for (const alt of ['', 'A kite', 'Kite 300', 'A kite|0', 'A kite|300px', '300|A kite']) {
      assert.deepEqual(readSize(alt), { alt });
    }
  });

  it('is written as it was read', () => {
    for (const written of ['A kite', 'A kite|300', 'A kite|300x200', '|300', '']) {
      assert.equal(writeSize(readSize(written)), written);
    }
  });

  it('keeps its shape at another width', () => {
    const widthOf = (written: string, width?: number) =>
      writeSize(resized(readSize(written), width));
    assert.equal(widthOf('A kite', 300), 'A kite|300');
    assert.equal(widthOf('A kite|300', 150), 'A kite|150');
    assert.equal(widthOf('A kite|300x200', 150), 'A kite|150x100');
    assert.equal(widthOf('A kite|300x200'), 'A kite');
  });
});
