import type { Url } from '@wompland/domain';

/** The most characters in each part of a pin. Browsers and servers commonly refuse longer URLs. */
export const PIN_LIMITS = { url: 2048, title: 200, description: 1000, tag: 50 } as const;

/** What a person says about a page when they save it. */
export interface PinDraft {
  url: Url;
  title: string;
  description: string;
  /** In lower case, once each. */
  tags: string[];
  readLater: boolean;
  isPrivate: boolean;
}

export interface Pin extends PinDraft {
  id: string;
  /** In ISO 8601. An import keeps the date of the original. */
  createdAt: string;
  updatedAt: string;
}

/** A person's pins are on two shelves. A list shows one of them and says nothing of the other. */
export type Shelf = 'pins' | 'private';

export const shelfOf = ({ isPrivate }: PinDraft): Shelf => (isPrivate ? 'private' : 'pins');

/** A pin as someone typed it. */
export type PinFields = Omit<PinDraft, 'url'> & { url: string };

export type PinErrors = Partial<Record<'url' | 'title' | 'description' | 'tags', string>>;

export type CheckedPin =
  { kind: 'valid'; draft: PinDraft } | { kind: 'invalid'; errors: PinErrors };

/** The one place that says what can be a pin, whether it comes from a form, a file or an agent. */
export function checkPin(fields: PinFields): CheckedPin {
  const url = pinnableUrl(fields.url);
  const title = oneLine(fields.title);
  const description = fields.description.trim();
  const tags = cleanTags(fields.tags);
  const errors: PinErrors = {
    ...(url === undefined && {
      url: `Enter a web address, such as https://example.com, of at most ${PIN_LIMITS.url} characters.`,
    }),
    ...(title === '' && { title: 'Enter a title.' }),
    ...(title.length > PIN_LIMITS.title && {
      title: `The title can have at most ${PIN_LIMITS.title} characters.`,
    }),
    ...(description.length > PIN_LIMITS.description && {
      description: `The description can have at most ${PIN_LIMITS.description} characters.`,
    }),
    ...(!tags.every(isTag) && {
      tags: `A tag can have at most ${PIN_LIMITS.tag} characters, and no commas.`,
    }),
  };
  if (url === undefined || Object.keys(errors).length > 0) return { kind: 'invalid', errors };
  const { readLater, isPrivate } = fields;
  return { kind: 'valid', draft: { url, title, description, tags, readLater, isPrivate } };
}

/** `text` as an http(s) URL, or undefined when it is not one. Another scheme could run as a script. */
export function pinnableUrl(text: string): Url | undefined {
  const url = URL.parse(text.trim());
  if (url === null || !/^https?:$/.test(url.protocol)) return undefined;
  return url.href.length > PIN_LIMITS.url ? undefined : (url.href as Url);
}

/** The tags in a form field, which commas separate. */
export const splitTags = (text: string): string[] => cleanTags(text.split(','));

export const cleanTags = (tags: string[]): string[] => [
  ...new Set(tags.map((tag) => oneLine(tag).toLowerCase()).filter((tag) => tag !== '')),
];

const isTag = (tag: string) => tag.length <= PIN_LIMITS.tag && !tag.includes(',');

export const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** At most `length` characters, without half of an emoji at the end. */
export const cut = (text: string, length: number): string =>
  text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
