import type { RiverListReading } from '@wompland/domain';

import type { ListCopy, River, Store } from '../db/store.ts';
import { listReading } from '../list-reading.ts';
import { riverPath } from '../river-path.ts';

/** A river as pages show it. */
export interface ShownRiver {
  path: string;
  opmlUrl: string;
  title: string;
  description: string | null;
  isPrivate: boolean;
  /** The copy of the list that it shows. */
  copy: ListCopy;
  /** How RiverWomp last read the list. */
  reading: RiverListReading;
}

/** What the owner wrote wins over the OPML head, which wins over the bare URL. */
export function shownRiver(store: Store, river: River): ShownRiver {
  const copy = store.visibility.copyShownBy(river);
  const list = store.lists.get(copy.key);
  const head = list?.head ?? {};
  return {
    path: riverPath(store.usernames.publicNameOf(river.owner), river.slug),
    opmlUrl: river.opmlUrl,
    title: river.title ?? (head.title || river.opmlUrl),
    description: river.description ?? (head.description || null),
    isPrivate: river.isPrivate,
    copy,
    reading: listReading(list),
  };
}
