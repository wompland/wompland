import type { PublishedOpmlList } from '@wompland/domain';
import { z } from 'zod';

/** What a person says about a river they follow. */
export interface RiverDraft {
  opmlUrl: string;
  /** The last part of the river's address, `/r/<username>/<slug>/`. */
  slug: string;
  title: string | null;
  description: string | null;
  /** Whether only its owner may see it. */
  isPrivate: boolean;
}

/** The most characters each field of the river form may hold. */
export const RIVER_FIELD_LIMITS = { url: 2048, slug: 60, title: 200, description: 1000 } as const;

export type RiverField = keyof typeof RIVER_FIELD_LIMITS;

/** The river form's fields as the person typed them. */
export type RiverForm = Record<RiverField, string> & Pick<RiverDraft, 'isPrivate'>;

/** What is wrong with each field that is. */
export type RiverFormErrors = Partial<Record<RiverField, string>>;

export type ParsedRiverForm =
  { kind: 'valid'; draft: RiverDraft } | { kind: 'invalid'; errors: RiverFormErrors };

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

const tooLong = (field: RiverField) =>
  `Use at most ${RIVER_FIELD_LIMITS[field].toLocaleString('en-US')} characters.`;

const optionalText = (field: RiverField) =>
  z
    .string()
    .trim()
    .max(RIVER_FIELD_LIMITS[field], tooLong(field))
    .transform((text) => text || null);

const formSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(1, { error: 'Enter the address of an OPML list.', abort: true })
      .max(RIVER_FIELD_LIMITS.url, { error: tooLong('url'), abort: true })
      .refine(isWebUrl, {
        error: 'Enter a web address that starts with https:// or http://.',
        abort: true,
      })
      .refine(
        hasNoCredentials,
        'Leave the username and password out of the address. River pages show it.',
      ),
    slug: z
      .string()
      .trim()
      .max(RIVER_FIELD_LIMITS.slug, tooLong('slug'))
      .refine(
        (slug) => slug === '' || SLUG_PATTERN.test(slug),
        'Use lowercase letters, digits and dashes, and start with a letter or digit.',
      ),
    title: optionalText('title'),
    description: optionalText('description'),
    isPrivate: z.boolean(),
  })
  .transform(({ url, slug, title, description, isPrivate }, ctx): RiverDraft => {
    const chosen = slug || slugFromUrl(new URL(url));
    if (chosen === '') {
      ctx.addIssue({ code: 'custom', path: ['slug'], message: 'Enter a slug for this address.' });
    }
    return { opmlUrl: url, slug: chosen, title, description, isPrivate };
  });

/** A blank slug becomes one made from the URL, and a blank title or description none. */
export function parseRiverForm(form: RiverForm): ParsedRiverForm {
  const result = formSchema.safeParse(form);
  if (result.success) return { kind: 'valid', draft: result.data };
  const errors: RiverFormErrors = {};
  for (const { path, message } of result.error.issues) errors[path[0] as RiverField] ??= message;
  return { kind: 'invalid', errors };
}

/** `https://public.andrewshell.org/pxlarea.opml` becomes `public-andrewshell-org-pxlarea`. */
export function slugFromUrl(url: URL): string {
  const path = url.pathname.replace(/\.opml$/i, '').replace(/\/(subscriptions)?$/i, '');
  return slugFromText(`${url.hostname}${path}`.replace(/^www\./, ''));
}

/**
 * A list another womp publishes, as this form would hold it. Its slug may have
 * characters a river's cannot, such as the dot in `blogroll.opml`.
 */
export function formForPublishedList({
  url,
  slug,
  title,
  private: isPrivate = false,
}: PublishedOpmlList): RiverForm {
  return {
    url,
    slug: slugFromText(slug.replace(/\.opml$/i, '')),
    title: title.trim().slice(0, RIVER_FIELD_LIMITS.title),
    description: '',
    isPrivate,
  };
}

/** The text as a slug, cut to fit, or nothing when it has no letter or digit a slug can hold. */
export function slugFromText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, RIVER_FIELD_LIMITS.slug)
    .replace(/-$/, '');
}

function isWebUrl(text: string): boolean {
  const url = URL.parse(text);
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
}

function hasNoCredentials(text: string): boolean {
  const url = new URL(text);
  return url.username === '' && url.password === '';
}
