import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDocument } from 'yaml';

import { readEntry, writeEntry, type FrontMatter } from '../src/content/entry-text.ts';
import { SiteProblem } from '../src/site-problem.ts';

const FILE = `---
# From the old site
layout:   story.njk
title: What was your first job?   # as asked
tags: [work,  'early years']
date: 2024-01-05
order: 010
---


I sold shoes.

It was fun.
`;
const POST = `---
date: '2026-09-14T19:05:00Z'
like-of:
  url: https://source.example/ # the original
  author:
    name: Dave
# Copies
syndication:
  - https://social.example/1
---
`;
const change = (text: string, data: FrontMatter, body = readEntry(text).body) =>
  writeEntry(text, { data, body });

describe('an entry', () => {
  it('has what its front matter says as it is written, and its text', () => {
    assert.deepEqual(readEntry(FILE), {
      data: {
        layout: 'story.njk',
        title: 'What was your first job?',
        tags: ['work', 'early years'],
        date: '2024-01-05',
        order: '010',
      },
      body: 'I sold shoes.\n\nIt was fun.',
    });
  });

  it('stays the same to the byte when nothing changed', () => {
    const files = [
      FILE,
      POST,
      FILE.replaceAll('\n', '\r\n'),
      'Only text',
      '\r\rold\r',
      '---\ntitle: a\nnote: b\u2028--- c\n---\nText\n',
      `\uFEFF${FILE}`,
      '---\ntitle: |\n  two\n  lines\n---\n',
      '\n\n  code first\n\n',
      '',
      '---\n---\n',
      '---\ntitle:\n---',
      '---\ntitle: >-\n  two\n  lines\nmore: 1\n---\nText  \n\n',
    ];
    for (const file of files) {
      const { data, body } = readEntry(file);
      assert.equal(writeEntry(file, { data, body: body.replaceAll('\n', '\r\n') }), file);
    }
  });

  it('changes only one value', () => {
    assert.equal(
      change(FILE, { title: 'What was your last job?' }),
      FILE.replace('first job', 'last job'),
    );
  });

  it('changes a list or a map, and nothing around it', () => {
    assert.equal(
      change(FILE, { tags: ['work'] }),
      FILE.replace("tags: [work,  'early years']", 'tags:\n  - work'),
    );
    const cited = { url: 'https://source.example/', name: 'Source' };
    assert.equal(
      change(POST, { 'like-of': cited }),
      POST.replace(/ # the original[\s\S]*Dave/, '\n  name: Source'),
    );
  });

  it('takes a name away with its value', () => {
    assert.equal(change(FILE, { date: undefined }), FILE.replace('date: 2024-01-05\n', ''));
    assert.equal(change(FILE, { nothing: undefined }), FILE);
    const { data } = readEntry(change(POST, { 'like-of': undefined }));
    assert.deepEqual(Object.keys(data), ['date', 'syndication']);
  });

  it('changes only its text', () => {
    const changed = change(FILE, {}, '\r\nI sold hats.\r\n\r\nReally.\r\n\r\n');
    assert.equal(changed, FILE.replace('I sold shoes.\n\nIt was fun.', 'I sold hats.\n\nReally.'));
  });

  it('keeps the line breaks of its file', () => {
    const data = { title: 'New', tags: ['a', 'b'], place: 'Rome' };
    const changed = change(FILE.replaceAll('\n', '\r\n'), data, 'a\nb');
    assert.doesNotMatch(changed, /[^\r]\n/);
    const { data: read, body } = readEntry(changed);
    assert.deepEqual({ ...read, ...data }, read);
    assert.equal(body, 'a\nb');
  });

  it('writes text so that it stays text', () => {
    for (const title of [
      '7:45',
      'yes',
      'null',
      '12',
      '2026-01-05',
      '2026-09-14T19:05:00Z',
      'Rome: a story #1',
      '- "quoted" \\ it’s',
      "it's",
      '{a}',
      '---',
      '%x',
      '@home',
      'two\nlines',
      'x'.repeat(300) + ' y',
    ]) {
      for (const file of [FILE, '', '---\ntitle:\n---\n', '---\ntitle: |\n  a\nb: 1\n---\n']) {
        const changed = change(file, { title }, 'Text');
        assert.equal(readEntry(changed).data.title, title);
        const [, frontMatter = ''] = changed.split(/^---\n/m);
        // Eleventy reads YAML 1.1, where 7:45 is a number.
        assert.equal(parseDocument(frontMatter, { version: '1.1' }).get('title'), title);
      }
    }
  });

  it('can be new', () => {
    const changed = change('', { title: 'Hello', draft: true }, 'First words');
    assert.equal(changed, '---\ntitle: Hello\ndraft: true\n---\n\nFirst words\n');
  });

  it('is refused when changing it could break it', () => {
    const files = {
      'a value that another one uses': '---\ntitle: &t a\nother: *t\n---\n',
      'no end': '---\ntitle: a\n',
      'not YAML': '---json\n{"title": "a"}\n---\n',
      'not valid': '---\ntitle: "a\n---\n',
      'no names': '---\n- a\n---\n',
      'a name twice': '---\ntitle: a\ntitle: b\n---\n',
    };
    for (const [what, file] of Object.entries(files)) {
      assert.throws(() => change(file, { title: 'new' }, ''), SiteProblem, what);
    }
  });
});
