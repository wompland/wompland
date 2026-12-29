import { html } from 'hono/html';

import { titleFieldOf } from '../content/collection-fields.ts';
import type { Entry } from '../content/collections.ts';
import { instantIn } from '../content/fields.ts';
import {
  citeIn,
  kindOf,
  ownText,
  photosIn,
  tagsIn,
  textOf,
  type PostKind,
} from '../content/post-kinds.ts';
import type { Collection } from '../site-config.ts';
import { icon } from './icons.ts';
import type { Html } from './layout.ts';

export type EntryStatus = 'published' | 'draft' | 'scheduled' | 'unlisted';

/** What a list says about an entry. */
export interface EntrySummary {
  name: string;
  version: string;
  title: string;
  status: EntryStatus;
  kind: PostKind | undefined;
  /** The host of the page that it cites. */
  source: string;
  tags: string[];
  /** When it was published, or for a wiki page when it changed. */
  at: Temporal.Instant | undefined;
  problem: string | undefined;
}

/** Longer than a list can show. */
const MAX_TITLE_LENGTH = 300;
const MAX_WORDS_LENGTH = 90;
/** Enough for the first words, whatever Markdown is between them. Looking through all of a long text is slow. */
const START_LENGTH = 1000;

export function summaryOf(
  collection: Collection,
  entry: Entry,
  now: Temporal.Instant,
): EntrySummary {
  const { name, version, data, body, problem } = entry;
  const kind = collection.type === 'posts' && problem === undefined ? kindOf(data) : undefined;
  const at = instantIn(data.date) ?? instantIn(data.updated) ?? instantIn(name.slice(0, 10));
  const title = textOf(data[titleFieldOf(collection)]) || wordsOf(entry, kind) || name;
  return {
    name,
    version,
    title: ownText(title.slice(0, MAX_TITLE_LENGTH)),
    status: statusOf(collection, data, now),
    kind,
    source: ownText(hostOf(kind?.relation === undefined ? '' : citeIn(data[kind.relation]).url)),
    tags: tagsIn(data.tags).map(ownText),
    at: collection.type === 'custom' && data.date === undefined ? undefined : at,
    problem: body === '' && problem !== undefined ? ownText(problem) : undefined,
  };
}

function statusOf({ type }: Collection, data: Entry['data'], now: Temporal.Instant): EntryStatus {
  if (data.draft === true) return 'draft';
  const date = type === 'posts' ? instantIn(data.date) : undefined;
  if (date !== undefined && Temporal.Instant.compare(date, now) > 0) return 'scheduled';
  return data.visibility === 'unlisted' ? 'unlisted' : 'published';
}

/** What an entry without a title is about. */
function wordsOf({ data, body }: Entry, kind: PostKind | undefined): string {
  if (kind?.relation !== undefined && kind.id !== 'reply') {
    const { name, url } = citeIn(data[kind.relation]);
    return `${kind.verb} ${name || url}`;
  }
  const words = body
    .slice(0, START_LENGTH)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]|\[\[|\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (words === '') return photosIn(data.photo)[0]?.alt ?? '';
  return words.length <= MAX_WORDS_LENGTH
    ? words
    : `${words.slice(0, MAX_WORDS_LENGTH).replace(/\W*\s+\S*$/, '')}…`;
}

const hostOf = (url: string) => URL.parse(url)?.hostname.replace(/^www\./, '') ?? '';

/** From new to old, and those without a date by title after that. */
export function byTime(a: EntrySummary, b: EntrySummary): number {
  if (a.at !== undefined && b.at !== undefined) return Temporal.Instant.compare(b.at, a.at);
  if (a.at === undefined && b.at === undefined) return a.title.localeCompare(b.title, 'en');
  return a.at === undefined ? 1 : -1;
}

export function entryRow(entry: EntrySummary, path: string, timeZone: string, end?: Html): Html {
  const { title, kind, source, tags, at, status, problem } = entry;
  const details = [kind?.label, source, tags.map((tag) => `#${tag}`).join(' ')].filter(Boolean);
  return html`<li class="border-base-300 flex items-start gap-4 border-b-2 py-3">
    ${kind && html`<span class="mt-1 text-(--muted)">${icon(kind.id)}</span>`}
    <div class="min-w-0 flex-1">
      <a class="block font-semibold underline-offset-4 hover:underline" href="${path}">${title}</a>
      ${details.length === 0 ? '' : html`<p class="text-small text-(--muted)">${details.join(' · ')}</p>`}
      ${problem && html`<p class="text-small text-error">${problem}</p>`}
    </div>
    <div class="text-small flex shrink-0 flex-col items-end gap-1 text-(--muted)">
      ${status === 'published' ? '' : statusBadge(status)} ${at && shortDate(at, timeZone)} ${end}
    </div>
  </li>`;
}

const STATUS_LABELS: Record<EntryStatus, string> = {
  published: 'Published',
  draft: 'Draft',
  scheduled: 'Scheduled',
  unlisted: 'Unlisted',
};

export function statusBadge(status: EntryStatus): Html {
  const style = {
    published: 'badge-success',
    draft: 'badge-outline',
    scheduled: 'badge-accent',
    unlisted: 'badge-info',
  }[status];
  return html`<span class="badge badge-sm text-label font-semibold ${style}"
    >${STATUS_LABELS[status]}</span
  >`;
}

export function shortDate(at: Temporal.Instant, timeZone: string): Html {
  const date = at.toZonedDateTimeISO(timeZone);
  const isThisYear = date.year === Temporal.Now.zonedDateTimeISO(timeZone).year;
  const text = date.toLocaleString('en', {
    day: 'numeric',
    month: 'short',
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
  return html`<time class="whitespace-nowrap tabular-nums" datetime="${at.toString()}"
    >${text}</time
  >`;
}
