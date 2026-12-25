import { oneLine } from './one-line.ts';

export const FIELD_TYPES = [
  'text',
  'long-text',
  'date',
  'date-time',
  'switch',
  'tags',
  'lines',
  'picture',
  'choice',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Something in the front matter that a person can change in a form. */
export interface Field {
  name: string;
  type: FieldType;
  label?: string | undefined;
  hint?: string | undefined;
  /** What a choice means that nobody made. */
  whenEmpty?: string;
  options?: string[] | undefined;
}

/** What a switch sends when it is on. */
export const ON = 'on';

/** A value as a form holds it. Undefined for one that the type of the field cannot show. */
export function toForm({ type }: Field, value: unknown, timeZone: string): string | undefined {
  if (value === undefined || value === null) return '';
  switch (type) {
    case 'switch':
      if (value === true) return ON;
      return value === false ? '' : undefined;
    case 'tags':
    case 'lines': {
      const lines = Array.isArray(value) ? value : [value];
      if (!lines.every(isLine)) return undefined;
      return lines.map(String).join(type === 'tags' ? ', ' : '\n');
    }
    case 'date-time':
      return typeof value === 'string' ? toLocal(value, timeZone) : undefined;
    case 'date':
      return typeof value === 'string' ? dateIn(value) : undefined;
    case 'long-text':
      return isLine(value) ? String(value) : undefined;
    default:
      return isLine(value) ? oneLine(String(value)) : undefined;
  }
}

/** What the front matter gets for the text of a form. Undefined for nothing. */
export function fromForm({ type }: Field, text: string, timeZone: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  switch (type) {
    case 'switch':
      return trimmed === ON ? true : undefined;
    case 'tags':
      return listOf(trimmed.split(','));
    case 'lines':
      return listOf(trimmed.split(/[\r\n]+/));
    case 'date-time':
      return toInstant(trimmed, timeZone);
    case 'date':
      return dateIn(trimmed);
    case 'long-text':
      return trimmed.replace(/\r\n?/g, '\n');
    default:
      return oneLine(trimmed);
  }
}

const isLine = (value: unknown) => typeof value === 'string' || typeof value === 'number';

function listOf(texts: string[]): string[] | undefined {
  const items = new Set(texts.map((text) => text.trim()).filter(Boolean));
  return items.size === 0 ? undefined : [...items];
}

const dateIn = (text: string) => /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0];

/** The moment that a date in the front matter names. Eleventy reads one without a zone as UTC. */
export function instantIn(value: unknown): Temporal.Instant | undefined {
  if (typeof value !== 'string') return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(value) ? value.replace(' ', 'T') : value);
  if (Number.isNaN(date.getTime())) return undefined;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(value) || !value.includes(':');
  return (hasZone ? date : new Date(`${value.replace(' ', 'T')}Z`)).toTemporalInstant();
}

/** Such as `2026-09-14T14:05`, as the clocks of the site show it. */
function toLocal(text: string, timeZone: string): string | undefined {
  const local = instantIn(text)?.toZonedDateTimeISO(timeZone).toPlainDateTime();
  return local?.toString({ smallestUnit: 'minute' });
}

function toInstant(local: string, timeZone: string): string | undefined {
  try {
    return instantText(Temporal.PlainDateTime.from(local).toZonedDateTime(timeZone).toInstant());
  } catch {
    return undefined;
  }
}

/** Such as `2026-09-14T19:05:00Z`. */
export const instantText = (instant: Temporal.Instant) =>
  instant.toString({ smallestUnit: 'second' });

/** The time zone when it is a real one, and UTC otherwise. */
export function timeZoneOf(name: unknown): string {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: String(name) }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}
