import { seenIn, type SentEntry } from './entry-form.ts';
import type { Asked } from './own-collection.ts';
import type { PersonContext } from './own-site.ts';

/** Reads the form of an entry, which is new or was there before. */
export async function sentFrom(
  c: PersonContext,
  { collection, timeZone }: Asked,
  isNew: boolean,
): Promise<SentEntry> {
  const form = await c.req.formData();
  const seen = isNew ? {} : seenIn(form);
  return { collection, timeZone, form, seen, isNew, now: Temporal.Now.instant() };
}
