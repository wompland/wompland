import { pagePathOf, TakenPaths } from '../content/addresses.ts';
import type { Collections, Entry } from '../content/collections.ts';
import { ownText } from '../content/post-kinds.ts';
import type { Asked } from './own-collection.ts';

/** Where the other pages of the site are that readers can see. `name` is the entry that is asked about. */
export async function takenBy(
  collections: Collections,
  { site, collection, shown, settings }: Asked,
  name: string,
): Promise<TakenPaths> {
  const paths = Object.values(shown.collections).map(async (one) => {
    const isOther = (entry: Entry) => one.folder !== collection.folder || entry.name !== name;
    const taken = await collections.list(site, one, (entry) => {
      if (entry.data.draft === true || !isOther(entry)) return undefined;
      const path = pagePathOf(one, entry, settings.wikiBase);
      return path && ownText(path);
    });
    return taken.filter((path) => path !== undefined);
  });
  return new TakenPaths((await Promise.all(paths)).flat());
}
