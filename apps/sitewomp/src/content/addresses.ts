import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import { fileNameFor, type Entry } from './collections.ts';
import type { FrontMatter } from './entry-text.ts';
import { instantIn, toForm } from './fields.ts';
import { textOf } from './post-kinds.ts';

type Named = Pick<Entry, 'name' | 'data'>;

const MAX_BASE_LENGTH = 200;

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

/** Where 11ty-mdweb puts the page of an entry. Undefined when that is not known, or it has none. */
export function pagePathOf(
  collection: Collection,
  entry: Named,
  wikiBase: unknown,
): string | undefined {
  const [path, other] = possiblePagePaths(collection, entry, wikiBase);
  return other === undefined ? path : undefined;
}

/** Where the page of an entry can be. None for a site that decides that itself. */
export function possiblePagePaths(
  { type }: Collection,
  { name, data }: Named,
  wikiBase: unknown,
): string[] {
  if (type === 'custom') return [];
  if (type === 'wiki') {
    const base = textOf(wikiBase) || 'wiki';
    // It is in the address of every page, so a long one would take a lot of memory.
    return base.length > MAX_BASE_LENGTH ? [] : [`/${base}/${slugify(name) || 'untitled'}/`];
  }
  const slug = slugify(textOf(data.title)) || wordsIn(name);
  if (data.permalink === false) return [];
  if (textOf(data.permalink) !== '') return [textOf(data.permalink)];
  if (type === 'pages') return [`/${slug}/`];
  const [, year, month] = /^(\d{4})-(\d{2})/.exec(textOf(data.date) || name) ?? [];
  // At the end of a month it depends on the quotes around the date, which are not known here.
  if (year === undefined) return [];
  const written = `${year}-${month}`;
  const inUtc = instantIn(data.date)?.toString().slice(0, 7) ?? written;
  const months = new Set([written, inUtc]);
  return [...months].map((one) => `/${one.replace('-', '/')}/${slug}/`);
}

/** Where the other pages of a site are. */
export class TakenPaths {
  readonly #paths: Set<string>;

  constructor(paths: (string | undefined)[]) {
    this.#paths = new Set(paths.filter((path) => path !== undefined).map(bare));
  }

  has(path: string): boolean {
    return this.#paths.has(bare(path));
  }
}

/** Such as `about` for `/about/`, `about/` and `/about/index.html`, which are the same file. */
const bare = (path: string) =>
  path.replace(/(^|\/)index\.html$/, '').replace(/^\/+|(?<!\/)\/+$/g, '');

export const isSamePath = (a: string, b: string) => bare(a) === bare(b);

export interface Move {
  collection: Collection;
  timeZone: string;
  /** Undefined when readers could not see it before. */
  before: Named | undefined;
  after: Named;
  /** Whether the person chose the words of the address. */
  isNamed: boolean;
  taken: TakenPaths;
}

/**
 * What the front matter has to say about the address. 11ty-mdweb makes one from the title when the file has
 * none. So a page would move with its title, and two posts with the same title would stop the build.
 */
export function settledAddress(move: Move): FrontMatter {
  const { collection, timeZone, before, after, isNamed, taken } = move;
  const { type } = collection;
  if (type !== 'posts' && type !== 'pages') return {};
  // Such a page is kept away from the site.
  if (after.data.permalink === false) return {};
  const isDraft = after.data.draft === true;
  // The title of a draft can still change, but not the words that the person chose.
  if (isDraft && before === undefined && !isNamed) return {};
  if (textOf(after.data.permalink) !== '') {
    const isNew = before === undefined || after.data.permalink !== before.data.permalink;
    if (isNew && !isDraft) refuseTaken(textOf(after.data.permalink), taken);
    return {};
  }
  // Whoever empties the address wants the usual one.
  if (before !== undefined && textOf(before.data.permalink) === '') {
    const path = pagePathOf(collection, before, undefined);
    const isSame = path === pagePathOf(collection, after, undefined) && !isDraft;
    return isSame || path === undefined ? {} : { permalink: path };
  }
  if (isDraft && !isNamed) return {};
  const title = isNamed ? '' : slugify(fileNameFor(textOf(after.data.title)));
  const words = title || slugify(wordsIn(after.name)) || wordsIn(after.name);
  const day = toForm({ name: 'date', type: 'date-time' }, after.data.date, timeZone) || after.name;
  const folder =
    type === 'posts' && /^\d{4}-\d{2}/.test(day) ? `/${day.slice(0, 7).replace('-', '/')}` : '';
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

export function refuseTaken(path: string | undefined, taken: TakenPaths): void {
  if (path === undefined || !taken.has(path)) return;
  throw new SiteProblem(`Another page already has the address ${path}. Change one of them first.`);
}
