import { describe, expect, it } from 'vitest';

import { parseRiverForm, type RiverForm } from '../src/river-draft.ts';

const LIST = 'https://example.com/list.opml';
const form = (fields: Partial<RiverForm>): RiverForm => ({
  url: LIST,
  slug: '',
  title: '',
  description: '',
  isPrivate: false,
  ...fields,
});

function draftOf(fields: Partial<RiverForm>) {
  const parsed = parseRiverForm(form(fields));
  if (parsed.kind === 'invalid') throw new Error(JSON.stringify(parsed.errors));
  return parsed.draft;
}

function errorsOf(fields: Partial<RiverForm>) {
  const parsed = parseRiverForm(form(fields));
  return parsed.kind === 'invalid' ? parsed.errors : {};
}

describe('parseRiverForm', () => {
  it('trims every field, and reads a blank title or description as none', () => {
    expect(
      draftOf({ url: ` ${LIST} `, slug: ' news ', title: ' News ', description: '  ' }),
    ).toEqual({
      opmlUrl: LIST,
      slug: 'news',
      title: 'News',
      description: null,
      isPrivate: false,
    });
  });

  it.each([
    ['https://public.andrewshell.org/pxlarea.opml', 'public-andrewshell-org-pxlarea'],
    ['https://www.iheartrss.com/subscriptions.opml', 'iheartrss-com'],
    ['https://example.com/', 'example-com'],
    ['https://example.com/My_List%20one.OPML', 'example-com-my-list-20one'],
  ])('makes a blank slug from %s', (url, slug) => {
    expect(draftOf({ url }).slug).toBe(slug);
  });

  it('cuts a slug made from a long URL to one that is allowed', () => {
    const { slug } = draftOf({ url: `https://example.com/${'a'.repeat(47)}/${'b'.repeat(100)}` });
    expect(slug).toBe(`example-com-${'a'.repeat(47)}`);
  });

  it.each([
    ['nothing', ''],
    ['text that is no URL', 'example.com/list.opml'],
    ['a script', 'javascript:alert(1)'],
    ['a file', 'file:///etc/passwd'],
    ['a username', 'https://ada@example.com/list.opml'],
    ['a password', 'https://ada:secret@example.com/list.opml'],
    ['more than 2048 characters', `https://example.com/${'a'.repeat(2048)}`],
  ])('refuses a url that is %s', (_what, url) => {
    expect(Object.keys(errorsOf({ url }))).toEqual(['url']);
  });

  it.each(['Capital', 'two words', 'under_score', '-dash', 'dot.opml', 'a'.repeat(61)])(
    'refuses the slug %s',
    (slug) => {
      expect(Object.keys(errorsOf({ slug }))).toEqual(['slug']);
    },
  );

  it('refuses a title over 200 characters and a description over 1000', () => {
    expect(draftOf({ title: 'a'.repeat(200), description: 'b'.repeat(1000) }).title).toHaveLength(
      200,
    );
    const errors = errorsOf({ title: 'a'.repeat(201), description: 'b'.repeat(1001) });
    expect(Object.keys(errors)).toEqual(['title', 'description']);
  });

  it('reports every field that is wrong at once', () => {
    expect(Object.keys(errorsOf({ url: 'x', slug: 'X' }))).toEqual(['url', 'slug']);
  });
});
