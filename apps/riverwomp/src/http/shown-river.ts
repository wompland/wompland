import type { River, Store } from '../db/store.ts';
import { riverPath } from '../river-path.ts';

/** A river as pages show it. */
export interface ShownRiver {
  path: string;
  opmlUrl: string;
  title: string;
  description: string | null;
  isPrivate: boolean;
}

/** What the owner wrote wins over the OPML head, which wins over the bare URL. */
export function shownRiver(store: Store, river: River): ShownRiver {
  const head = store.lists.get(river.opmlUrl)?.head ?? {};
  return {
    path: riverPath(store.usernames.publicNameOf(river.owner), river.slug),
    opmlUrl: river.opmlUrl,
    title: river.title ?? (head.title || river.opmlUrl),
    description: river.description ?? (head.description || null),
    isPrivate: river.isPrivate,
  };
}
