import { isDeepStrictEqual } from 'node:util';

import { fieldsOf, titleFieldOf } from '../content/collection-fields.ts';
import { fileNameFor } from '../content/collections.ts';
import type { EntryContent, FrontMatter } from '../content/entry-text.ts';
import { fromForm, instantText, toForm } from '../content/fields.ts';
import {
  citeIn,
  kindOf,
  kindWithId,
  photosIn,
  RELATIONS,
  RSVP_ANSWERS,
  textOf,
  writtenCite,
  writtenPhotos,
  type Cite,
  type PostKind,
} from '../content/post-kinds.ts';
import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';

/** What a person sent from the page of an entry. */
export interface SentEntry {
  collection: Collection;
  form: FormData;
  /** The front matter that the person saw. What they left alone keeps what someone else made of it. */
  seen: FrontMatter;
  isNew: boolean;
  timeZone: string;
  now: Temporal.Instant;
}

const FIRST_WORDS = 6;

/** What the person changed in the front matter. Undefined takes a name away. */
export function sentData(sent: SentEntry): FrontMatter {
  const { collection, seen } = sent;
  const data = {
    ...(collection.type === 'posts' ? postData(sent, seen) : {}),
    ...fieldData(sent, seen),
  };
  return collection.type === 'custom' ? data : { ...data, ...stateData(sent, data) };
}

/** What a page of an entry sent about the version on it. */
export function seenIn(form: FormData): FrontMatter {
  try {
    const seen: unknown = JSON.parse(lastText(form, 'seen') ?? '{}');
    return typeof seen === 'object' && seen !== null ? (seen as FrontMatter) : {};
  } catch {
    return {};
  }
}

/** The body, and the front matter of the file with what the person typed in it, to show it again. */
export function typedEntry(sent: SentEntry, current: FrontMatter): EntryContent {
  const data = Object.entries({ ...current, ...sentData(sent) });
  const known = data.filter(([, value]) => value !== undefined);
  return { data: Object.fromEntries(known), body: bodyIn(sent.form) };
}

export const bodyIn = (form: FormData) => lastText(form, 'body') ?? '';

function fieldData({ collection, form, timeZone }: SentEntry, current: FrontMatter): FrontMatter {
  const kind = kindIn(form);
  const data: FrontMatter = {};
  for (const field of fieldsOf(collection)) {
    const text = lastText(form, `field-${field.name}`);
    const shown = toForm(field, current[field.name], timeZone);
    if (text === undefined || shown === undefined) continue;
    // A kind without a title still sends the hidden field.
    if (field.name === 'title' && kind !== undefined && !kind.hasTitle) continue;
    const value = fromForm(field, text, timeZone);
    // A form cannot say everything in the same way as the file, such as a tag that is there twice.
    const before = fromForm(field, shown, timeZone);
    if (!isDeepStrictEqual(value, before)) data[field.name] = value;
  }
  return data;
}

/** What the kind of a post decides. Another kind takes away what made it the one before. */
function postData({ form }: SentEntry, current: FrontMatter): FrontMatter {
  const kind = kindIn(form);
  if (kind === undefined) return {};
  const before = kindOf(current);
  const isOther = kind.id !== before.id;
  const data: FrontMatter = {};
  if (isOther) for (const relation of RELATIONS) data[relation] = undefined;
  if (isOther && !kind.hasTitle) data.title = undefined;
  if (kind.relation !== undefined) {
    const cited = current[kind.relation] ?? (before.relation && current[before.relation]);
    const cite = citeFrom(form);
    data[kind.relation] = isSame(cite, citeIn(cited)) ? cited : writtenCite(cite, cited);
  }
  if (kind.id === 'rsvp') data.rsvp = answerIn(form, current.rsvp);
  else if (before.id === 'rsvp') data.rsvp = undefined;
  if (form.has('photo-url')) data.photo = photosFrom(form, current.photo);
  // What stayed the same is no change, because someone else can have changed it.
  const changes = Object.entries(data).filter(([name, value]) => value !== current[name]);
  return Object.fromEntries(changes);
}

/** Whether readers see the entry, and since when. */
function stateData(sent: SentEntry, data: FrontMatter): FrontMatter {
  const { collection, form, now, seen, isNew } = sent;
  const state: FrontMatter = {};
  const status = lastText(form, 'status');
  if (status === 'draft') state.draft = true;
  if (status === 'published' && seen.draft === true) state.draft = undefined;
  const isDraft = 'draft' in state ? state.draft === true : seen.draft === true;
  const date = 'date' in data ? data.date : seen.date;
  // A file that was public without a date has the one in its name.
  const isFirst = isNew || seen.draft === true;
  if (collection.type === 'posts' && isFirst && !isDraft && date === undefined)
    state.date = instantText(now);
  if (lastText(form, 'mark-updated') === 'on') state.updated = instantText(now);
  return state;
}

/** The name of the file of a new entry. */
export function newName({ collection, form, timeZone, now }: SentEntry, data: FrontMatter): string {
  const typed = fileNameFor(lastText(form, 'slug') ?? '');
  const title = fileNameFor(textOf(data[titleFieldOf(collection)]));
  if (collection.type !== 'posts') return typed || title;
  const local = now.toZonedDateTimeISO(timeZone);
  const day = toForm({ name: 'date', type: 'date-time' }, data.date, timeZone)?.slice(0, 10);
  const words = typed || title || fileNameFor(firstWords(bodyIn(form)) || citeFrom(form).name);
  const time = local.toPlainTime().toString({ smallestUnit: 'second' }).replaceAll(':', '');
  return `${day || local.toPlainDate().toString()}-${words || time}`;
}

const firstWords = (text: string) => text.trim().split(/\s+/).slice(0, FIRST_WORDS).join(' ');

const kindIn = (form: FormData): PostKind | undefined => kindWithId(lastText(form, 'kind') ?? '');

function citeFrom(form: FormData): Cite {
  const part = (name: string) => (lastText(form, `cite-${name}`) ?? '').trim();
  return {
    url: part('url'),
    name: part('name'),
    author: part('author'),
    authorUrl: part('author-url'),
    site: part('site'),
    published: part('published'),
    text: part('text').replace(/\r\n?/g, '\n'),
  };
}

const isSame = (cite: Cite, other: Cite) =>
  Object.entries(cite).every(([name, value]) => other[name as keyof Cite] === value);

function answerIn(form: FormData, current: unknown): unknown {
  const answer = lastText(form, 'rsvp') ?? '';
  if (!(answer in RSVP_ANSWERS)) return current;
  return textOf(current).toLowerCase() === answer ? current : answer;
}

function photosFrom(form: FormData, current: unknown): unknown {
  const alts = form.getAll('photo-alt');
  const photos = form
    .getAll('photo-url')
    .map((url, index) => ({ url: textOf(url), alt: textOf(alts[index]) }))
    .filter(({ url }) => url !== '');
  if (JSON.stringify(photos) === JSON.stringify(photosIn(current))) return current;
  if (photos.length === 0) return undefined;
  return writtenPhotos(photos, current);
}

/** A switch sends an empty text first, so that it says something when it is off. */
export function lastText(form: FormData, name: string): string | undefined {
  return textsOf(form, name).at(-1);
}

export const textsOf = (form: FormData, name: string): string[] =>
  form.getAll(name).filter((value) => typeof value === 'string');

/** A post can be a like without a word, but it has to be something. */
export function refuseIncomplete({ collection, form }: SentEntry, data: FrontMatter): void {
  if (collection.type !== 'posts') return;
  const kind = kindIn(form);
  if (kind?.relation !== undefined) {
    const { url } = citeFrom(form);
    const address = URL.parse(url);
    if (address === null || !/^https?:$/.test(address.protocol)) {
      throw new SiteProblem(`A ${kind.label} needs the address of its page, such as https://….`);
    }
    return;
  }
  const isEmpty = bodyIn(form).trim() === '' && textOf(data.title) === '';
  if (isEmpty && photosIn(data.photo).length === 0 && !RELATIONS.some((name) => data[name])) {
    throw new SiteProblem('There is nothing in it yet. Write something first.');
  }
}
