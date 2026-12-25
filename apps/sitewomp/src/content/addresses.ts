import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Entry } from './collections.ts';
import type { FrontMatter } from './entry-text.ts';
import { toForm } from './fields.ts';
import { textOf } from './post-kinds.ts';

type Named = Pick<Entry, 'name' | 'data'>;

/** Letters that `normalize` leaves alone. */
const PLAIN_LETTERS: Record<string, string> = {
  ...{ ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ħ: 'h', ı: 'i', ŋ: 'n' },
};

/** As 11ty-mdweb makes a part of an address, so that both find the same page. */
function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[ßæœøđðłþħıŋ]/g, (letter) => PLAIN_LETTERS[letter] ?? '')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The file name without its day. */
const wordsIn = (name: string) => name.replace(/^\d{4}-\d{2}-\d{2}-(?=.)/, '');

/** Where 11ty-mdweb puts the page of an entry. Undefined for a site that decides that itself. */
export function pathOf(
  { type }: Collection,
  { name, data }: Named,
  wikiBase: unknown,
): string | undefined {
  if (type === 'custom') return undefined;
  if (type === 'wiki') return `/${textOf(wikiBase) || 'wiki'}/${slugify(name) || 'untitled'}/`;
  const slug = slugify(textOf(data.title)) || wordsIn(name);
  if (textOf(data.permalink) !== '') return textOf(data.permalink);
  if (type === 'pages') return `/${slug}/`;
  const [, year, month] = /^(\d{4})-(\d{2})/.exec(textOf(data.date) || name) ?? [];
  return year === undefined ? undefined : `/${year}/${month}/${slug}/`;
}

export interface Move {
  collection: Collection;
  timeZone: string;
  /** Undefined when readers could not see it before. */
  before: Named | undefined;
  after: Named;
  /** Where the other entries are. */
  taken: Set<string | undefined>;
}

/**
 * What the front matter has to say about the address. 11ty-mdweb makes one from the title when the file has
 * none. So a page would move with its title, and two posts with the same title would stop the build.
 */
export function settledAddress({ collection, timeZone, before, after, taken }: Move): FrontMatter {
  const { type } = collection;
  if ((type !== 'posts' && type !== 'pages') || after.data.draft === true) return {};
  if (textOf(after.data.permalink) !== '') {
    const isNew = before === undefined || after.data.permalink !== before.data.permalink;
    if (isNew) refuseTaken(textOf(after.data.permalink), taken);
    return {};
  }
  if (before !== undefined) {
    const path = pathOf(collection, before, undefined);
    return path === pathOf(collection, after, undefined) ? {} : { permalink: path };
  }
  const words = slugify(wordsIn(after.name)) || wordsIn(after.name);
  const day = toForm({ name: 'date', type: 'date-time' }, after.data.date, timeZone);
  const folder = type === 'posts' && day ? `/${day.slice(0, 7).replace('-', '/')}` : '';
  for (let count = 1; ; count++) {
    const permalink = `${folder}/${words}${count === 1 ? '' : `-${count}`}/`;
    if (!taken.has(permalink)) return { permalink };
  }
}

/** Undefined when the file names a page of another site. */
export function addressOn(site: string, path: string): string | undefined {
  const address = URL.parse(path, site);
  return address?.origin === new URL(site).origin ? address.href : undefined;
}

export function refuseTaken(path: string | undefined, taken: Set<string | undefined>): void {
  if (path === undefined || !taken.has(path)) return;
  throw new SiteProblem(`Another page already has the address ${path}. Change one of them first.`);
}
