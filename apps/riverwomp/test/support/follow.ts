import type { Store } from '../../src/db/store.ts';
import { LOCAL_OWNER, type OwnerId } from '../../src/owner.ts';

/** Makes the person's rivers name exactly these OPML lists, and no one else's change. */
export function follow(store: Store, opmlUrls: string[], owner: OwnerId = LOCAL_OWNER): void {
  for (const river of store.rivers.listFor(owner)) store.rivers.delete(owner, river.id);
  opmlUrls.forEach((opmlUrl, index) =>
    store.rivers.create(owner, {
      opmlUrl,
      slug: `list-${index}`,
      title: null,
      description: null,
      isPrivate: false,
    }),
  );
}
