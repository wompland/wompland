import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDocument } from 'yaml';

import { readEntry, writeEntry } from '../src/entry-text.ts';
import { SiteProblem } from '../src/site-problem.ts';

const FILE = `---
# From the old site
layout:   story.njk
title: What was your first job?   # as asked
tags: [work,  'early years']
date: 2024-01-05
---


I sold shoes.

It was fun.
`;
const FIELDS = ['title'];
const change = (text: string, fields: Record<string, string>, body?: string) =>
  writeEntry(text, { fields, body: body ?? readEntry(text, []).body });

describe('an entry', () => {
  it('has its fields, and its text without the empty lines around it', () => {
    assert.deepEqual(readEntry(FILE, ['title', 'date', 'place']), {
      fields: { title: 'What was your first job?', date: '2024-01-05', place: '' },
      body: 'I sold shoes.\n\nIt was fun.',
    });
  });

  it('stays the same to the byte when nothing changed', () => {
    const files = [
      FILE,
      FILE.replaceAll('\n', '\r\n'),
      'Only text',
      '\r\rold\r',
      '---\ntitle: a\nnote: b\u2028--- c\n---\nText\n',
      `\uFEFF${FILE}`,
      '---\ntitle: Qui\u00a0?  Moi \n---\n',
      '---\ntitle: |\n  two\n  lines\n---\n',
      '\n\n  code first\n\n',
      '',
      '---\n---\n',
      '---\ntitle:\n---',
      '---\ntitle: >-\n  two\n  lines\nmore: 1\n---\nText  \n\n',
    ];
    for (const file of files) {
      const { fields, body } = readEntry(file, FIELDS);
      const asSent = body.replaceAll('\n', '\r\n');
      assert.equal(writeEntry(file, { fields, body: asSent }), file);
    }
  });

  it('changes only the value of a field', () => {
    const changed = change(FILE, { title: 'What was your last job?' });
    assert.equal(changed, FILE.replace('first job', 'last job'));
  });

  it('changes only its text', () => {
    const changed = change(FILE, {}, '\r\nI sold hats.\r\n\r\nReally.\r\n\r\n');
    assert.equal(changed, FILE.replace('I sold shoes.\n\nIt was fun.', 'I sold hats.\n\nReally.'));
  });

  it('keeps the line breaks of its file', () => {
    const changed = change(FILE.replaceAll('\n', '\r\n'), { title: 'New', place: 'Rome' }, 'a\nb');
    assert.doesNotMatch(changed, /[^\r]\n/);
    assert.deepEqual(readEntry(changed, ['title', 'place']), {
      fields: { title: 'New', place: 'Rome' },
      body: 'a\nb',
    });
  });

  it('writes a value so that it stays text', () => {
    for (const title of [
      '7:45',
      'yes',
      'null',
      '12',
      'Rome: a story #1',
      '- "quoted" \\ it’s',
      '{a}',
      '---',
      '%x',
      '@home',
      'x'.repeat(300) + ' y',
    ]) {
      for (const file of [FILE, '', '---\ntitle:\n---\n', '---\ntitle: |\n  a\nb: 1\n---\n']) {
        const changed = change(file, { title }, 'Text');
        assert.deepEqual(readEntry(changed, FIELDS), { fields: { title }, body: 'Text' });
        const [, frontMatter = ''] = changed.split(/^---\n/m);
        // Eleventy reads YAML 1.1, where 7:45 is a number.
        assert.equal(parseDocument(frontMatter, { version: '1.1' }).get('title'), title);
      }
    }
  });

  it('can be new', () => {
    const changed = change('', { title: 'Hello', place: '' }, 'First words');
    assert.equal(changed, '---\ntitle: Hello\n---\n\nFirst words\n');
  });

  it('is refused when changing it could break it', () => {
    const files = {
      'a list': '---\ntitle: [a, b]\n---\n',
      'a value that another one uses': '---\ntitle: &t a\nother: *t\n---\n',
      'no end': '---\ntitle: a\n',
      'not YAML': '---json\n{"title": "a"}\n---\n',
      'not valid': '---\ntitle: "a\n---\n',
      'no names': '---\n- a\n---\n',
      'a name twice': '---\ntitle: a\ntitle: b\n---\n',
    };
    for (const [what, file] of Object.entries(files)) {
      assert.throws(() => change(file, { title: 'new' }), SiteProblem, what);
    }
  });
});
