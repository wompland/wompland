import type { Store } from './db/store.ts';
import type { PersonId } from './person.ts';
import type { FollowedFeed, FollowedFolder, PostSelection, Subscriptions } from './posts.ts';

/** The feeds and folders a person follows, as they were at the last sync, with their unread posts. */
export function subscriptionsOf(
  { posts, syncs }: Pick<Store, 'posts' | 'syncs'>,
  person: PersonId,
): Subscriptions {
  const feeds = posts.followedFeeds(person);
  return {
    feeds,
    folders: foldersOf(feeds, syncs.list(person)?.folders ?? []),
    unread: feeds.reduce((sum, { unread }) => sum + unread, 0),
  };
}

/** How many unread posts the heading of a list says it has. Among starred posts that says nothing. */
export function unreadIn(
  { view, scope }: PostSelection,
  { feeds, folders, unread }: Subscriptions,
): number {
  if (view === 'starred') return 0;
  if (scope.kind === 'feed') return feeds.find(({ id }) => id === scope.feedId)?.unread ?? 0;
  if (scope.kind === 'folder')
    return folders.find(({ title }) => title === scope.title)?.unread ?? 0;
  return unread;
}

function foldersOf(
  feeds: FollowedFeed[],
  listFolders: { id: string; title: string }[],
): FollowedFolder[] {
  const folders = new Map<string, FollowedFolder>();
  for (const { id, title } of listFolders)
    folders.set(title, { title, listFolderId: id, unread: 0 });
  for (const feed of feeds) {
    // An included list can have a folder with the title of one of the list's own.
    for (const title of new Set(feed.folders.map((folder) => folder.title))) {
      const folder = folders.get(title) ?? { title, listFolderId: null, unread: 0 };
      folder.unread += feed.unread;
      folders.set(title, folder);
    }
  }
  return [...folders.values()].sort((a, b) => a.title.localeCompare(b.title));
}
