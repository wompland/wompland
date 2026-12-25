import type { FrontMatter } from './entry-text.ts';

export type Relation = 'in-reply-to' | 'repost-of' | 'like-of' | 'bookmark-of';
export type KindId =
  'note' | 'article' | 'photo' | 'bookmark' | 'reply' | 'repost' | 'like' | 'rsvp';

/** What a post can be. */
export interface PostKind {
  id: KindId;
  label: string;
  /** What a person does with it. */
  purpose: string;
  /** Says in a list what the post did with the page that it cites. */
  verb?: string;
  /** The name in the front matter of the page that it cites. */
  relation?: Relation;
  hasTitle: boolean;
}

/** In the order that a person chooses from. */
export const POST_KINDS: PostKind[] = [
  { id: 'note', label: 'Note', purpose: 'A short thought without a title', hasTitle: false },
  { id: 'article', label: 'Article', purpose: 'A longer post with a title', hasTitle: true },
  { id: 'photo', label: 'Photo', purpose: 'One or more pictures', hasTitle: true },
  {
    id: 'bookmark',
    label: 'Link',
    purpose: 'A page worth keeping',
    verb: 'Bookmarked',
    relation: 'bookmark-of',
    hasTitle: true,
  },
  {
    id: 'reply',
    label: 'Reply',
    purpose: 'An answer to a page',
    verb: 'Replied to',
    relation: 'in-reply-to',
    hasTitle: true,
  },
  {
    id: 'repost',
    label: 'Repost',
    purpose: 'A page to pass on',
    verb: 'Reposted',
    relation: 'repost-of',
    hasTitle: false,
  },
  {
    id: 'like',
    label: 'Like',
    purpose: 'A page you like',
    verb: 'Liked',
    relation: 'like-of',
    hasTitle: false,
  },
  {
    id: 'rsvp',
    label: 'RSVP',
    purpose: 'Whether you go to an event',
    verb: 'Answered',
    relation: 'in-reply-to',
    hasTitle: true,
  },
];

export const RELATIONS: Relation[] = ['in-reply-to', 'repost-of', 'like-of', 'bookmark-of'];

export const RSVP_ANSWERS = {
  yes: 'Going',
  no: 'Not going',
  maybe: 'Maybe',
  interested: 'Interested',
};

export const kindWithId = (id: string) => POST_KINDS.find((kind) => kind.id === id);

/** What a post is, by the rules of 11ty-mdweb. */
export function kindOf(data: FrontMatter): PostKind {
  const id = kindIdOf(data);
  return kindWithId(id)!;
}

function kindIdOf(data: FrontMatter): KindId {
  const cites = (relation: Relation) => citeIn(data[relation]).url !== '';
  if (cites('in-reply-to') && textOf(data.rsvp).toLowerCase() in RSVP_ANSWERS) return 'rsvp';
  if (cites('repost-of')) return 'repost';
  if (cites('like-of')) return 'like';
  if (cites('in-reply-to')) return 'reply';
  if (photosIn(data.photo).length > 0) return 'photo';
  if (cites('bookmark-of')) return 'bookmark';
  return textOf(data.title) === '' ? 'note' : 'article';
}

/** A page that a post is about. Every part is empty when the post does not say it. */
export interface Cite {
  url: string;
  name: string;
  author: string;
  authorUrl: string;
  site: string;
  published: string;
  text: string;
}

export function citeIn(value: unknown): Cite {
  const map = mapOf(typeof value === 'string' ? { url: value } : value);
  const author = mapOf(typeof map.author === 'string' ? { name: map.author } : map.author);
  return {
    url: textOf(map.url),
    name: textOf(map.name),
    author: textOf(author.name),
    authorUrl: textOf(author.url),
    site: textOf(map.site),
    published: textOf(map.published),
    text: textOf(map.text),
  };
}

/** `cite` for the front matter, with whatever else `current` says about the page. */
export function writtenCite(cite: Cite, current: unknown): unknown {
  const { url, name, site, published, text } = cite;
  const { author: _, ...others } = mapOf(typeof current === 'string' ? { url: current } : current);
  const author = writtenAuthor(cite, mapOf(current).author);
  const map = withoutEmpty({ ...others, url, name, author, site, published, text });
  return Object.keys(map).length === 1 ? url : map;
}

function writtenAuthor({ author: name, authorUrl: url }: Cite, current: unknown): unknown {
  // Several authors do not fit in the form, so they stay until someone types another.
  if (Array.isArray(current) && name === '' && url === '') return current;
  const map = withoutEmpty({ ...mapOf(current), name, url });
  return Object.keys(map).join() === 'name' ? name : map;
}

export interface Photo {
  url: string;
  alt: string;
}

export function photosIn(value: unknown): Photo[] {
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((photo) => mapOf(typeof photo === 'string' ? { url: photo } : photo))
    .map(({ url, alt }) => ({ url: textOf(url), alt: textOf(alt) }))
    .filter(({ url }) => url !== '');
}

/** `photos` for the front matter, with whatever else `current` says about each. */
export function writtenPhotos(photos: Photo[], current: unknown): unknown {
  const before = Array.isArray(current) ? (current as unknown[]) : [current];
  return photos.map((photo) => {
    const known = before.find((one) => photosIn(one)[0]?.url === photo.url);
    if (known !== undefined && photosIn(known)[0]?.alt === photo.alt) return known;
    const { alt: _, ...others } = mapOf(known);
    return { ...others, url: photo.url, ...(photo.alt !== '' && { alt: photo.alt }) };
  });
}

export const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

/** A copy, because a part of a text keeps the whole text in memory. `structuredClone` gives the same part. */
export const ownText = (text: string): string => Buffer.from(text).toString();

/** More than anyone gives one entry. A file can have thousands, which take a lot of memory in a list. */
const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 100;

/** The texts in a value such as the tags, which can also be only one. */
export function tagsIn(value: unknown): string[] {
  const all: unknown[] = Array.isArray(value) ? value : [value];
  const texts = all.slice(0, MAX_TAGS).map(textOf);
  // A short file can name the same text many times.
  return [...new Set(texts)].filter(({ length }) => length > 0 && length <= MAX_TAG_LENGTH);
}

function mapOf(value: unknown): Record<string, unknown> {
  const isMap = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isMap ? (value as Record<string, unknown>) : {};
}

function withoutEmpty(map: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(map).filter(([, value]) => {
      if (value === undefined || value === '') return false;
      return typeof value !== 'object' || value === null || Object.keys(value).length > 0;
    }),
  );
}
