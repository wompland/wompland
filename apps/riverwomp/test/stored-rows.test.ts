import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import MarkdownIt from 'markdown-it';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore } from '../src/db/store.ts';
import { riverView } from '../src/http/river.ts';
import { htmlSafeText } from '../src/parse/html.ts';
import { MAX_OUTLINE_DEPTH, MAX_OUTLINE_NODES } from '../src/parse/limits.ts';
import { httpUrl } from '../src/parse/links.ts';
import { sanitizeHtml } from '../src/parse/sanitize.ts';
import { renderItem } from '../src/render/item-body.ts';
import type { OutlineNode, ParsedItem } from '../src/types.ts';
import { scriptVectors } from './support/source-feed.ts';

const LIST = 'https://example.com/list.opml';
const A = 'https://a.example/feed.xml';
const at = (hour: number) => `2026-11-02T0${hour}:00:00.000Z`;
const plain: ParsedItem = { guid: 'g', pubDate: at(0), title: 'T', description: 'D' };
const outlined: ParsedItem = {
  guid: 'o',
  pubDate: at(0),
  title: 'Outlined',
  description: 'Its <b>description</b>',
  outline: { text: 'Top', subs: [{ text: 'Sub' }] },
};
const marked: ParsedItem = {
  guid: 'm',
  pubDate: at(0),
  title: 'Marked',
  markdowntext: 'Some *markdown*',
};

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-rows-'));
  path = join(dir, 'river.db');
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function open() {
  const store = openStore(path);
  store.lists.sync([LIST], at(0));
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] }, at(0));
  return store;
}

/**
 * A database whose rows River stored, then something else wrote to: `sql` runs on
 * the file, and the next store to open it builds every body again.
 */
function written(items: ParsedItem[], sql: string, ...params: SQLInputValue[]): void {
  const store = open();
  store.feeds.recordFetched(A, { items }, { now: at(1), nextCheckAt: at(1), oldestAllowed: at(0) });
  store.close();
  const db = new DatabaseSync(path);
  db.prepare(sql).run(...params);
  db.exec(`UPDATE settings SET value = '0' WHERE key = 'render_version'`);
  db.close();
}

/** The bodies the reopened store shows, by guid order of the items stored. */
function reopened(): (string | undefined)[] {
  const store = open();
  const rows = store.items.riverRows(LIST, at(0), 5);
  store.close();
  return rows.sort((a, b) => a.id - b.id).map((row) => row.body);
}

const nested = (levels: number): OutlineNode =>
  levels === 0 ? { text: 'Leaf' } : { text: 'Node', subs: [nested(levels - 1)] };
/** `levels` deep, as text: JSON.stringify would overflow the stack building it. */
const nestedJson = (levels: number): string =>
  `${'{"text":"Node","subs":['.repeat(levels)}{"text":"Leaf"}${']}'.repeat(levels)}`;
const wide = (nodes: number): OutlineNode => ({
  text: 'Top',
  subs: Array.from({ length: nodes - 1 }, () => ({ text: 'Sub' })),
});

describe('a stored outline that the parser could not have written', () => {
  const setOutline = `UPDATE items SET outline_json = ? WHERE guid = 'o'`;
  const withoutOutline = renderItem({ ...outlined, outline: undefined }).body;

  it.each([
    ['is cut short', '{"text":"Top","subs":[{"text":"Su'],
    ['is empty', ''],
    ['is null', 'null'],
    ['is a list', '[{"text":"Top"}]'],
    ['has subs that are no list', '{"text":"Top","subs":{"text":"Sub"}}'],
    ['has a sub that is no node', '{"text":"Top","subs":[null]}'],
    ['has an attribute that is no text', '{"text":"Top","permalink":5}'],
    ['nests thousands deep', nestedJson(5_000)],
    ['nests one level too deep', nestedJson(MAX_OUTLINE_DEPTH + 1)],
    ['has one node too many', JSON.stringify(wide(MAX_OUTLINE_NODES + 1))],
  ])('is not shown when it %s: River opens, and shows the description', (_name, json) => {
    written([plain, outlined], setOutline, json);
    expect(reopened()).toEqual([renderItem(plain).body, withoutOutline]);
  });

  it.each([
    ['as deep as the parser keeps one', nested(MAX_OUTLINE_DEPTH)],
    ['of as many nodes as the parser keeps', wide(MAX_OUTLINE_NODES)],
  ])('is shown when it is %s', (_name, outline) => {
    written([outlined], setOutline, JSON.stringify(outline));
    expect(reopened()).toEqual([renderItem({ ...outlined, outline }).body]);
  });
});

describe('a stored row whose render throws', () => {
  it('has no body, so River opens and the river shows its title', () => {
    written([plain, marked], `UPDATE items SET body_html = 'old'`);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(MarkdownIt.prototype, 'parse').mockImplementation(() => {
      throw new Error('no render');
    });
    const store = open();
    const rows = store.items.riverRows(LIST, at(0), 5).sort((a, b) => a.id - b.id);
    store.close();
    expect(rows.map((row) => row.body)).toEqual([renderItem(plain).body, undefined]);
    const shown = riverView({ items: rows, feeds: [] }).sections[0]?.items;
    expect(shown?.[1]?.body).toBe(
      '<div class="divTitledItem"><div class="divTitle">Marked</div></div>',
    );
    expect(warned).toHaveBeenCalledOnce();
    expect(warned.mock.calls[0]?.[0]).toContain('no render');
  });
});

describe('a stored row that something other than the parser wrote', () => {
  const HOSTILE = {
    title: '<img src=x onerror=alert(1)>T',
    link: 'javascript:alert(1)',
    description: '<p onclick="alert(1)">D</p><script>alert(1)</script>',
  };

  it.each(Object.entries(HOSTILE))(
    'puts no markup of its own in a body through its %s',
    (column, value) => {
      const linked = { ...plain, link: 'https://a.example/1' };
      written([linked], `UPDATE items SET ${column} = ? WHERE guid = 'g'`, value);
      const [body = ''] = reopened();
      expect(scriptVectors(body)).toEqual([]);
      const asParsed = { title: 'T', link: undefined, description: '<p>D</p>' };
      expect(body).toBe(
        renderItem({ ...linked, [column]: asParsed[column as keyof typeof asParsed] }).body,
      );
    },
  );

  it('is rendered as stored when the parser wrote it', () => {
    const rich: ParsedItem = {
      guid: 'r',
      pubDate: at(0),
      title: htmlSafeText('Fish &amp; chips &lt;b&gt; &amp;amp; café')!,
      link: httpUrl("https://a.example/a?b=1&c='d'", undefined)!,
      description: sanitizeHtml(
        '<p>One &amp; two &lt; three&nbsp;four <a href="https://a.example/?a=1&amp;b=2">link</a>' +
          '<img src="https://a.example/i.png" alt="An &quot;image&quot;"><br> &copy; &#x27;</p>',
      ),
    };
    expect(rich.title).toContain('&lt;b&gt;');
    expect(rich.description).toContain('<img');
    written([rich], `UPDATE items SET body_html = 'old'`);
    expect(reopened()).toEqual([renderItem(rich).body]);
  });
});
