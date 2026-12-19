import { z } from 'zod';

/** What a person says about a list of theirs. */
export interface ListDraft {
  title: string;
  /** The last part of the list's address, `/l/<username>/<slug>.opml`. */
  slug: string;
}

/** The most characters each field of the list form may hold. */
export const LIST_FIELD_LIMITS = { title: 200, slug: 60 } as const;

export type ListField = keyof typeof LIST_FIELD_LIMITS;

/** The list form's fields as the person typed them. */
export type ListForm = Record<ListField, string>;

/** What is wrong with each field that is. */
export type ListFormErrors = Partial<Record<ListField, string>>;

export type ParsedListForm =
  { kind: 'valid'; draft: ListDraft } | { kind: 'invalid'; errors: ListFormErrors };

const tooLong = (field: ListField) => `Use at most ${LIST_FIELD_LIMITS[field]} characters.`;

const formSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Enter a title.')
      .max(LIST_FIELD_LIMITS.title, tooLong('title')),
    slug: z
      .string()
      .trim()
      .max(LIST_FIELD_LIMITS.slug, tooLong('slug'))
      .regex(
        /^(?:[a-z0-9][a-z0-9-]*)?$/,
        'Use lowercase letters, digits and dashes, and start with a letter or digit.',
      ),
  })
  .transform(({ title, slug }, context): ListDraft => {
    const chosen = slug || slugFromText(title);
    if (chosen === '') {
      context.addIssue({ code: 'custom', path: ['slug'], message: 'Enter a slug for this title.' });
    }
    return { title, slug: chosen };
  });

/** A blank slug becomes one made from the title. */
export function parseListForm(form: ListForm): ParsedListForm {
  const result = formSchema.safeParse(form);
  if (result.success) return { kind: 'valid', draft: result.data };
  const errors: ListFormErrors = {};
  for (const { path, message } of result.error.issues) errors[path[0] as ListField] ??= message;
  return { kind: 'invalid', errors };
}

function slugFromText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, LIST_FIELD_LIMITS.slug)
    .replace(/-$/, '');
}
