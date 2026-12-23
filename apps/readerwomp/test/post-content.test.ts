import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { contentMarkup, startOfText } from '../src/post-content.ts';

describe('the content of a post', () => {
  it('opens links in a new tab that knows nothing of the reader', () => {
    assert.equal(
      contentMarkup('<a href="https://x.example/" target="_top" rel="opener">x</a>'),
      '<a target="_blank" rel="noopener noreferrer" href="https://x.example/">x</a>',
    );
  });

  it('has its headings below the title of the post', () => {
    assert.equal(contentMarkup('<h1>a</h1><h4>b</h4>'), '<h4>a</h4><h5>b</h5>');
  });

  it('has wide tables in a box that scrolls', () => {
    const table = '<table title="1&gt;2"><tbody><tr><td>x</td></tr></tbody></table>';
    assert.equal(
      contentMarkup(table),
      `<div class="table-scroll" tabindex="0" role="group" aria-label="Table">${table}</div>`,
    );
  });
});

describe('the start of the text', () => {
  it('has words and no markup, and keeps paragraphs apart', () => {
    assert.equal(
      startOfText('<p>One &amp; <b>two</b></p><p>&lt;three&gt;</p>'),
      'One & two <three>',
    );
  });

  it('is empty for a picture, and short for a long post', () => {
    assert.equal(startOfText('<img src="https://x.example/a.png">'), '');
    assert.equal(startOfText('<p>word </p>'.repeat(10_000)).length, 201);
  });
});
