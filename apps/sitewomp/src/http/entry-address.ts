import type { Entry } from '../content/collections.ts';
import { instantIn } from '../content/fields.ts';
import { textOf } from '../content/post-kinds.ts';
import type { SiteSettings } from '../content/site-settings.ts';
import type { Collection } from '../site-config.ts';

export interface AddressContext {
  collection: Collection;
  timeZone: string;
}

/** Where 11ty-mdweb puts the page of an entry. Undefined for a site that decides that itself. */
export function entryAddress(
  { collection, timeZone }: AddressContext,
  { name, data }: Entry,
  settings: SiteSettings,
  site: string,
): string | undefined {
  if (collection.type === 'custom') return undefined;
  const permalink = textOf(data.permalink);
  if (permalink !== '') return URL.parse(permalink, site)?.href;
  if (collection.type === 'pages') return new URL(`/${name}/`, site).href;
  if (collection.type === 'wiki') {
    return new URL(`/${textOf(settings.wikiBase) || 'wiki'}/${name}/`, site).href;
  }
  const [, day, slug = name] = /^(\d{4}-\d{2}-\d{2})-(.+)$/.exec(name) ?? [];
  const date = (instantIn(data.date) ?? instantIn(day))?.toZonedDateTimeISO(timeZone);
  if (date === undefined) return undefined;
  const month = String(date.month).padStart(2, '0');
  return new URL(`/${date.year}/${month}/${slug}/`, site).href;
}
