import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import { describe, expect, it, vi } from 'vitest';

import {
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_SOURCE_FIELD_LENGTH,
} from '../../src/parse/limits.ts';
import type { OutlineNode, ParsedFeed } from '../../src/types.ts';
import { parseFeed } from '../../src/parse/feed.ts';
import { markdownXml, node, parseItem } from '../support/source-feed.ts';

const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

const scriptingNews = (name: string): ParsedFeed =>
  parseFeed(fixture(name), {
    contentType: 'application/rss+xml',
    baseUrl: 'http://scripting.com/rss.xml',
  });

const outlineOf = (outlineXml: string): OutlineNode => parseItem(outlineXml).outline ?? {};

describe('Scripting News, as feedland.com serves it', () => {
  interface FeedLandItem {
    guid: string;
    markdowntext?: string;
    outline?: OutlineNode;
  }
  // Both fetched on 2026-11-12, minutes apart: the feed, and feedland.com's
  // getfeeditems for it.
  const ours = scriptingNews('scripting-drummer-rss.xml').items;
  const theirs = JSON.parse(fixture('feedland-scripting-items.json')) as FeedLandItem[];
  const shared = theirs.flatMap((their) => {
    const our = ours.find((item) => item.guid === their.guid);
    return our === undefined ? [] : [{ our, their }];
  });

  it('shares 23 items with the feed', () => {
    expect(shared).toHaveLength(23);
  });

  it('reads every markdowntext byte for byte', () => {
    for (const { our, their } of shared) {
      expect(their.markdowntext).toBeTypeOf('string');
      expect(our.markdowntext).toBe(their.markdowntext);
    }
  });

  it('reads every outline with the same keys, values and order', () => {
    for (const { our, their } of shared) {
      expect(their.outline).toBeTypeOf('object');
      expect(JSON.stringify(our.outline)).toBe(JSON.stringify(their.outline));
    }
  });

  it('reads both fields on every item of the feed that has them', () => {
    expect(ours).toHaveLength(46);
    expect(ours.filter((item) => item.markdowntext !== undefined)).toHaveLength(46);
    expect(ours.filter((item) => item.outline !== undefined)).toHaveLength(46);
  });
});

describe('source:markdown becomes markdowntext', () => {
  it('reads the older Scripting News fixture', () => {
    const feed = scriptingNews('scripting-rss.xml');
    expect(feed.items.filter((item) => item.markdowntext !== undefined)).toHaveLength(3);
    expect(feed.items[0]?.markdowntext).toMatch(
      /^\[Braintrust query\]\(https:\/\/mastodon\.social\/@davew\/117599300901987751\): /,
    );
    expect(feed.items[1]?.markdowntext).toMatch(/Bernie Sanders\.\n\nAt the beginning/);
  });

  it('decodes numeric character references once, as paragraph breaks arrive', () => {
    const item = parseItem('<source:markdown>One&#10;&#10;Two &amp;lt;b&gt;</source:markdown>');
    expect(item.markdowntext).toBe('One\n\nTwo &lt;b>');
  });

  it.each([
    '**Hi** [a](https://a.example/x?y=1&z=2) ![i](https://a.example/i.png) [m](mailto:me@a.example)',
    '> a quote\n\n    code with <b> & "quotes"\n\n<https://a.example/auto>',
    'Inline <a href="https://a.example/">link</a>, <i>italic</i> and <img src="https://a.example/i.png" border="0">.',
    '[a][x] and `1 < 2`\n\n[x]: https://a.example/ "A title"',
  ])('keeps %j exactly as the feed wrote it', (markdown) => {
    expect(parseItem(markdownXml(markdown)).markdowntext).toBe(markdown);
  });

  it('is left out when it is blank', () => {
    expect(parseItem(markdownXml(' \n '))).not.toHaveProperty('markdowntext');
  });

  it(`is left out past ${MAX_SOURCE_FIELD_LENGTH} characters, whole or not at all`, () => {
    const prose = 'Lorem ipsum dolor sit amet.\n'.repeat(MAX_SOURCE_FIELD_LENGTH / 16);
    const fits = `${prose.slice(0, MAX_SOURCE_FIELD_LENGTH - 1)}a`;
    expect(parseItem(markdownXml(fits)).markdowntext).toBe(fits);
    expect(parseItem(markdownXml(`${fits}a`))).not.toHaveProperty('markdowntext');
  });

  it('is kept as written when it is hostile, for the renderer to make safe', () => {
    const item = parseItem(markdownXml('<script>alert(1)</script>'));
    expect(item.markdowntext).toBe('<script>alert(1)</script>');
    expect(item.description).toBe('The description.');
  });
});

describe('an item that has a source field and no description', () => {
  const items = (...itemXml: string[]) =>
    parseFeed(
      `<rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>t</title>${itemXml.map((xml) => `<item>${xml}</item>`).join('')}</channel></rss>`,
      { contentType: 'application/rss+xml', baseUrl: 'https://x.example/feed.xml' },
    ).items;

  it('has no description from the parser, which renders nothing', () => {
    const parse = vi.spyOn(MarkdownIt.prototype, 'parse');
    const [item] = items(`<guid>1</guid>${markdownXml('Hi *there*')}`);
    expect(item).not.toHaveProperty('description');
    expect(item?.markdowntext).toBe('Hi *there*');
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it('with no guid or link either is told apart by its field as the feed wrote it', () => {
    const posts = [markdownXml('One'), markdownXml('Two'), node({ text: 'Three' })];
    const guids = items(...posts).map((item) => item.guid);
    expect(new Set(guids).size).toBe(3);
    expect(items(...posts).map((item) => item.guid)).toEqual(guids);
  });
});

describe('source:outline becomes outline', () => {
  it('reads attributes under lowercased names and children as subs, as FeedLand does', () => {
    const outline = outlineOf(
      node(
        { text: 'Title', type: 'outline', flInCalendar: 'true', isComment: 'false' },
        node({ text: 'One', permalink: 'https://x.example/#a1' }) +
          node({ text: 'Two', flNumberedSubs: 'true' }, node({ text: 'Two.one' })),
      ),
    );
    expect(outline).toEqual({
      text: 'Title',
      type: 'outline',
      iscomment: 'false',
      subs: [
        { text: 'One', permalink: 'https://x.example/#a1' },
        { text: 'Two', flnumberedsubs: 'true', subs: [{ text: 'Two.one' }] },
      ],
    });
  });

  it('keeps no attribute the renderer does not know', () => {
    const outline = outlineOf(
      node(
        { text: 'top' },
        node({
          text: 'sub',
          toggle: 'collapse',
          target: '<img src=x onerror=alert(1)>',
          inlineVideo: 'https://x.example/watch',
          subs: 'not children',
          onclick: 'alert(1)',
        }),
      ),
    );
    expect(outline).toEqual({ text: 'top', subs: [{ text: 'sub' }] });
  });

  it(`keeps ${MAX_OUTLINE_DEPTH} levels below the top node`, () => {
    let xml = node({ text: 'leaf' });
    for (let level = 0; level < MAX_OUTLINE_DEPTH + 5; level++)
      xml = node({ text: `level ${level}` }, xml);
    let depth = 0;
    for (let at = outlineOf(xml); at.subs !== undefined; at = at.subs[0]!) depth++;
    expect(depth).toBe(MAX_OUTLINE_DEPTH);
  });

  it(`keeps ${MAX_OUTLINE_NODES} nodes`, () => {
    const children = node({ text: 'child' }).repeat(MAX_OUTLINE_NODES + 5);
    expect(outlineOf(node({ text: 'top' }, children)).subs).toHaveLength(MAX_OUTLINE_NODES - 1);
  });

  it(`is left out when it is past ${MAX_SOURCE_FIELD_LENGTH} characters as JSON`, () => {
    const text = 'a'.repeat(MAX_SOURCE_FIELD_LENGTH / 2);
    expect(parseItem(node({ text })).outline).toEqual({ text });
    expect(parseItem(node({ text }, node({ text })))).not.toHaveProperty('outline');
  });

  it('is kept as written when it is hostile, for the renderer to make safe', () => {
    const text = '<img src="https://x.example/a" onerror="alert(1)">';
    const item = parseItem(node({ text: 'top' }, node({ text })));
    expect(item.outline).toEqual({ text: 'top', subs: [{ text }] });
    expect(item.description).toBe('The description.');
  });

  it('keeps the feed’s own text, which may hold inline markup', () => {
    const text = 'Some <a href="http://fargo.io/kim/">links</a> &amp; <b>bold</b>';
    const image = 'https://x.example/i.png';
    expect(outlineOf(node({ text: 'top' }, node({ text, image, inlineImage: image })))).toEqual({
      text: 'top',
      subs: [{ text, image, inlineimage: image }],
    });
  });
});
