import type { Collection } from '../site-config.ts';
import type { Field } from './fields.ts';

/** Where a field is on the page of an entry. */
export type Group = 'main' | 'publish' | 'tags' | 'address' | 'about' | 'copies';

export interface PlacedField extends Field {
  group: Group;
}

const TITLE: PlacedField = { name: 'title', type: 'text', group: 'main' };
const ADDRESS: PlacedField[] = [
  {
    name: 'permalink',
    type: 'text',
    label: 'Address',
    group: 'address',
    hint: 'Such as /about/. It stays the same when the title changes.',
  },
  {
    name: 'redirect_from',
    type: 'lines',
    label: 'Old addresses',
    group: 'address',
    hint: 'One on each line. They lead here.',
  },
];
const SUMMARY: PlacedField = {
  name: 'description',
  type: 'long-text',
  label: 'Summary',
  group: 'about',
  hint: 'For lists, feeds and search engines.',
};
const LANGUAGE: PlacedField = {
  name: 'lang',
  type: 'text',
  label: 'Language',
  group: 'about',
  hint: 'Such as fr, when it is not the one of the site.',
};
const VISIBILITY: PlacedField = {
  name: 'visibility',
  type: 'choice',
  group: 'publish',
  options: ['unlisted'],
  whenEmpty: 'Public',
  hint: 'An unlisted one has a page, and no list or feed names it.',
};
const HIDDEN: PlacedField = {
  name: 'noindex',
  type: 'switch',
  label: 'Hide from search engines',
  group: 'about',
};

/** What 11ty-mdweb reads from the front matter. The kind of a post has fields of its own. */
const MDWEB_FIELDS: Record<Collection['type'], PlacedField[]> = {
  custom: [],
  posts: [
    TITLE,
    { name: 'date', type: 'date-time', group: 'publish', hint: 'A later one waits until then.' },
    VISIBILITY,
    { name: 'tags', type: 'tags', group: 'tags' },
    { name: 'categories', type: 'tags', group: 'tags' },
    ...ADDRESS,
    SUMMARY,
    { name: 'author', type: 'text', group: 'about', hint: 'Empty for the person of the site.' },
    LANGUAGE,
    HIDDEN,
    {
      name: 'syndication',
      type: 'lines',
      label: 'Copies elsewhere',
      group: 'copies',
      hint: 'The address of each copy on its own line.',
    },
    {
      name: 'syndicate-to',
      type: 'lines',
      label: 'Send copies to',
      group: 'copies',
      hint: 'One name on each line, from syndicationTargets.json.',
    },
  ],
  pages: [
    TITLE,
    VISIBILITY,
    ...ADDRESS,
    SUMMARY,
    LANGUAGE,
    HIDDEN,
    {
      name: 'archive',
      type: 'switch',
      label: 'List every post by month',
      group: 'about',
      hint: 'Below the text of the page.',
    },
  ],
  wiki: [TITLE, SUMMARY, ...ADDRESS.slice(1), HIDDEN],
};

/** Everything that a person can change in the front matter of an entry. */
export function fieldsOf({ type, fields }: Collection): PlacedField[] {
  const known = MDWEB_FIELDS[type];
  const own = Object.entries(fields)
    .filter(([name]) => !known.some((field) => field.name === name))
    .map(([name, field]): PlacedField => {
      const details = typeof field === 'string' ? { type: field } : field;
      return { name, group: 'main', ...details };
    });
  return [...known, ...own];
}

/** The one that names each entry in lists, and gives a new one its file name. */
export const titleFieldOf = (collection: Collection): string => fieldsOf(collection)[0]?.name ?? '';
