import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState } from 'prosemirror-state';

import { OpenedMarkdown, schema } from '../src/client/editor/markdown-document.ts';

const PAGE = `Setext title
============
Right below, *with* _both_ kinds of
emphasis and a [link][home].


* star list
* of two

| a | b |
|---|---|
| 1 | 2 |

<aside>Raw HTML</aside>

See [[Markdown versions]] and a note.[^1]

    indented code

[home]: /
[^1]: The note.
`;

/** The Markdown after someone types `text` right after `after`. */
function typed(markdown: string, after: string, text: string): string {
  const opened = new OpenedMarkdown(markdown);
  const state = EditorState.create({ doc: opened.document });
  let position = -1;
  opened.document.descendants((node, start) => {
    const found = node.isText ? (node.text?.indexOf(after) ?? -1) : -1;
    if (found >= 0 && position < 0) position = start + found + after.length;
  });
  assert.ok(position >= 0, `${after} is not in the document`);
  return opened.markdownOf(state.apply(state.tr.insertText(text, position)).doc);
}

describe('Markdown in the visual editor', () => {
  it('stays the same to the byte when nobody edits it', () => {
    for (const markdown of [PAGE, '', '\n\nLate start', 'a\n\n\n\nb\n\n', '---\n***\n# x\ny']) {
      const opened = new OpenedMarkdown(markdown);
      assert.equal(opened.markdownOf(opened.document), markdown);
    }
  });

  it('changes only in the block that someone edits', () => {
    assert.equal(
      typed(PAGE, 'star list', '!'),
      PAGE.replace('\n* star list\n* of two', '- star list!\n- of two'),
    );
    assert.equal(
      typed(PAGE, '| 1 | 2 |', '\n| 3 | 4 |'),
      PAGE.replace('| 2 |', '| 2 |\n| 3 | 4 |'),
    );
    assert.equal(
      typed(PAGE, 'indented code', '?'),
      PAGE.replace('    indented code', '```\nindented code?\n```'),
    );
  });

  it('keeps wiki links and footnotes in a block that someone edits', () => {
    assert.equal(typed(PAGE, 'a note.', '!'), PAGE.replace('a note.', 'a note.!'));
  });

  it('writes what someone types as text, and not as Markdown', () => {
    assert.equal(typed('Say', 'Say', ' *hi* [x](y)'), String.raw`Say \*hi\* \[x\](y)`);
  });

  it('writes what looks like HTML as text', () => {
    const text = String.raw`Say a \<b> & \&amp; 1 < 2`;
    assert.equal(typed('Say', 'Say', ' a <b> & &amp; 1 < 2'), text);
  });

  it('keeps addresses, tasks and callouts in a block that someone edits', () => {
    for (const markdown of [
      'See <https://a.example/a_b_c>',
      'See https://a.example/pkg/__init__.py/_next_/a%C3%A9 and www.a.example',
      'See https://a.example/Mercury_(planet)/~me/a[1]#_ftn',
      '- [ ] See\n- [x] done_it',
      '> [!NOTE]\n> See',
    ]) {
      assert.equal(typed(markdown, 'See', '!'), markdown.replace('See', 'See!'));
    }
  });

  it('shows what it would lose as it is written', () => {
    for (const markdown of ['![*a* b](/a.jpg) See', '[^a](/b) See', 'See {{ page.url_a }}']) {
      const { document } = new OpenedMarkdown(markdown);
      assert.equal(document.firstChild?.type.name, 'source');
      assert.equal(typed(markdown, 'See', '!'), markdown.replace('See', 'See!'));
    }
  });

  it('writes new blocks apart from the others', () => {
    const opened = new OpenedMarkdown('one\n\ntwo\n');
    const [one, two] = [opened.document.child(0), opened.document.child(1)];
    const added = schema.node('paragraph', null, [schema.text('new')]);
    const markdownOf = (...nodes: (typeof one)[]) =>
      opened.markdownOf(schema.node('doc', null, nodes));
    assert.equal(markdownOf(one, added, two), 'one\n\nnew\n\ntwo\n');
    assert.equal(markdownOf(two, one), 'two\n\none');
  });
});
