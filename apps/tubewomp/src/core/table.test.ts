import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cellPasses, findColumn, parseTable } from './table.ts';

describe('parseTable', () => {
  it('splits tab-separated text, keeping empty cells and literal quotes', () => {
    assert.deepEqual(parseTable('\uFEFFa\tb\tc\r\n1\t\t"x\n\n', 'tab'), [
      ['a', 'b', 'c'],
      ['1', '', '"x'],
    ]);
  });

  it('reads quoted CSV cells with commas, line breaks and doubled quotes', () => {
    assert.deepEqual(parseTable('a,b\n"x, y","say ""hi""\nthere"\n,last\n"",', 'comma'), [
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
      ['', 'last'],
    ]);
  });

  it('says where a quoted cell is not closed', () => {
    assert.throws(() => parseTable('a,b\n1,"open\n', 'comma'), /Line 2/);
    assert.throws(() => parseTable('a,b\n"x"y,2', 'comma'), /Line 2/);
  });

  it('gives no rows for empty text', () => {
    assert.deepEqual(parseTable('', 'comma'), []);
    assert.deepEqual(parseTable('\n', 'tab'), []);
  });

  it('reads a large quoted cell', () => {
    const cell = 'x'.repeat(1_000_000);
    assert.deepEqual(parseTable(`"${cell}",b`, 'comma'), [[cell, 'b']]);
  });
});

describe('findColumn', () => {
  const header = ['name', 'URL', '2'];

  it('finds a header whatever its case, before trying it as a number', () => {
    assert.equal(findColumn(' url ', header, 3), 1);
    assert.equal(findColumn('2', header, 3), 2);
  });

  it('counts from 1, or back from -1', () => {
    assert.equal(findColumn('1', undefined, 3), 0);
    assert.equal(findColumn('-1', header, 3), 2);
    assert.equal(findColumn('-3', undefined, 3), 0);
  });

  it('names the columns there are when it finds none', () => {
    assert.throws(() => findColumn('link', header, 3), /No column "link".*name, URL, 2/);
    for (const column of ['0', '4', '-4', '1.5', 'url', '']) {
      assert.throws(() => findColumn(column, undefined, 3), /from 1 to 3/, column);
    }
  });
});

describe('cellPasses', () => {
  it('compares text without regard to case', () => {
    assert.equal(cellPasses('US', 'is', 'us'), true);
    assert.equal(cellPasses('US', 'is not', 'us'), false);
    assert.equal(cellPasses('New York', 'contains', 'york'), true);
    assert.equal(cellPasses('', 'is', ''), true);
  });

  it('orders dates as text and numbers as numbers', () => {
    assert.equal(cellPasses('2026-01-01', 'at least', '2026-01-01'), true);
    assert.equal(cellPasses('2025-12-31', 'at least', '2026-01-01'), false);
    assert.equal(cellPasses('2025-12-31', 'at least', '2025'), true);
    assert.equal(cellPasses('10', 'at least', '9'), true);
    assert.equal(cellPasses('10', 'at most', '9'), false);
  });

  it('keeps an empty cell out of every range', () => {
    assert.equal(cellPasses('', 'at most', '2026-01-01'), false);
    assert.equal(cellPasses(' ', 'at least', '0'), false);
  });
});
