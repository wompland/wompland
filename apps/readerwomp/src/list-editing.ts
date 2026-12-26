import { setTimeout as delay } from 'node:timers/promises';
import type { FolderChoice } from '@wompland/domain';

import type { Store } from './db/store.ts';
import { normalized } from './joined-feeds.ts';
import { EditRefusedError, ListsError, type OpmlLists, type OwnList } from './opml-lists.ts';
import type { ImportedFeed } from './opml-import.ts';
import type { PersonId } from './person.ts';
import type { FollowedFeed } from './posts.ts';
import type { Syncs } from './syncs.ts';

/** How many feeds of an import OpmlWomp looks for at once. */
const IMPORTS_AT_ONCE = 8;
/**
 * An app asks for the posts of a new feed once, right after adding it. It gives
 * up after 60 seconds, and OpmlWomp can take 25 of those to find the feed.
 */
const NEW_POSTS_WAIT_MS = 10_000;

export interface ListEditingDeps {
  store: Pick<Store, 'setups' | 'syncs' | 'feeds' | 'posts'>;
  opmlLists: Pick<
    OpmlLists,
    'addFeed' | 'changeFeed' | 'removeFeed' | 'renameFolder' | 'removeFolder'
  >;
  syncs: Pick<Syncs, 'syncList' | 'syncNewFeed'>;
  /** How long adding a feed waits for its posts. */
  newPostsWaitMs?: number;
}

export interface FeedChanges {
  title?: string;
  /** The title of a folder, which is made when the list lacks it. Null is for no folder. */
  folder?: string | null;
}

/** What came of adding an address. The number of a feed is ReaderWomp's own. */
export type Added =
  | { kind: 'feed'; id: number }
  /** It is a list of feeds, which the person's list now includes. */
  | { kind: 'include' }
  /** Nothing was added, because there are several feeds. */
  | { kind: 'choices' };

/** OpmlWomp made a change, and ReaderWomp could not read the list after it, so it shows the old one. */
export class UnreadChangeError extends Error {
  constructor() {
    super('The list was changed, but could not be read after that');
  }
}

/**
 * Changes the list that a person linked. OpmlWomp makes each change, and ReaderWomp then reads the
 * list again, so that it shows at once. When OpmlWomp does not make it, nothing changes here, and
 * the call fails with an `EditRefusedError` or a `ListsError`. An `UnreadChangeError` is for a change
 * that was made.
 */
export class ListEditing {
  private readonly deps: ListEditingDeps;

  constructor(deps: ListEditingDeps) {
    this.deps = deps;
  }

  /**
   * Adds what is at `address`, in no folder, and waits a while for the posts of a new feed. A feed
   * that is already there stays where it is.
   */
  async add(person: PersonId, address: string): Promise<Added> {
    const { result: added, isRead } = await this.editAndRead(person, (list) =>
      this.deps.opmlLists.addFeed(list, address),
    );
    if (added.kind === 'choices') return added;
    const isKept = added.kind === 'feed' && added.outcome === 'kept';
    if (!isRead && !isKept) throw new UnreadChangeError();
    if (added.kind === 'include') return added;
    if (added.outcome === 'added') {
      const { syncs, newPostsWaitMs = NEW_POSTS_WAIT_MS } = this.deps;
      await Promise.race([
        syncs.syncNewFeed(person, added.feed.feedUrl),
        delay(newPostsWaitMs, undefined, { ref: false }),
      ]);
    }
    const id = this.deps.store.feeds.idAt(person, normalized(added.feed.feedUrl));
    if (id === undefined) throw new UnreadChangeError();
    return { kind: 'feed', id };
  }

  async changeFeed(person: PersonId, feedId: number, changes: FeedChanges): Promise<void> {
    const feed = this.feed(person, feedId);
    if (feed === undefined) throw new EditRefusedError('Your list has no such feed.');
    const id = ownIdOf(feed);
    const { title, folder } = changes;
    await this.edit(person, (list) =>
      this.deps.opmlLists.changeFeed(list, id, {
        ...(title !== undefined && { title }),
        ...(folder !== undefined && { folder: folder === null ? null : { title: folder } }),
      }),
    );
  }

  /** Takes a feed out of one folder. It can be in others that included lists have. */
  async takeOutOfFolder(person: PersonId, feedId: number, folder: string): Promise<void> {
    const isThere = this.feed(person, feedId)?.folders.find(({ title }) => title === folder);
    if (isThere === undefined) return;
    if (isThere.includedFrom !== null) throw new EditRefusedError(INCLUDED);
    await this.changeFeed(person, feedId, { folder: null });
  }

  /** Does nothing when the person does not have the feed, or no longer. */
  async removeFeed(person: PersonId, feedId: number): Promise<void> {
    const feed = this.feed(person, feedId);
    if (feed === undefined) return;
    const id = ownIdOf(feed);
    await this.edit(person, (list) => this.deps.opmlLists.removeFeed(list, id));
  }

  async renameFolder(person: PersonId, title: string, newTitle: string): Promise<void> {
    this.refuseIncludedFolder(person, title);
    const id = this.ownFolderId(person, title);
    if (id === undefined) throw new EditRefusedError('Your list has no such folder.');
    await this.edit(person, (list) => this.deps.opmlLists.renameFolder(list, id, newTitle));
  }

  /** Its feeds stay in the list, in no folder. Does nothing when there is no such folder. */
  async removeFolder(person: PersonId, title: string): Promise<void> {
    this.refuseIncludedFolder(person, title);
    const id = this.ownFolderId(person, title);
    if (id === undefined) return;
    await this.edit(person, (list) => this.deps.opmlLists.removeFolder(list, id));
  }

  /**
   * Adds many feeds, and leaves out the ones that OpmlWomp cannot find. Gives how many those are.
   * What was added stays when OpmlWomp stops answering on the way, so it can be sent again.
   */
  async importFeeds(person: PersonId, feeds: ImportedFeed[]): Promise<number> {
    const waiting = [...feeds];
    let refused = 0;
    const work = async (list: OwnList) => {
      for (let feed = waiting.shift(); feed !== undefined; feed = waiting.shift()) {
        try {
          await this.importFeed(list, feed);
        } catch (error) {
          if (!(error instanceof EditRefusedError)) throw error;
          refused++;
        }
      }
    };
    const { isRead } = await this.editAndRead(person, (list) =>
      Promise.all(Array.from({ length: IMPORTS_AT_ONCE }, () => work(list))),
    );
    if (!isRead && refused < feeds.length) throw new UnreadChangeError();
    return refused;
  }

  private async importFeed(list: OwnList, { url, title, folder }: ImportedFeed): Promise<void> {
    const { opmlLists } = this.deps;
    const choice: FolderChoice | undefined = folder === undefined ? undefined : { title: folder };
    const added = await opmlLists.addFeed(list, url, choice);
    if (added.kind !== 'feed' || added.outcome !== 'added') return;
    if (title !== undefined && title !== added.feed.title) {
      await opmlLists.changeFeed(list, added.feed.id, { title });
    }
  }

  private async edit(person: PersonId, work: (list: OwnList) => Promise<void>): Promise<void> {
    const { isRead } = await this.editAndRead(person, work);
    if (!isRead) throw new UnreadChangeError();
  }

  /** `isRead` is whether the list here is the one after the change. */
  private async editAndRead<T>(
    person: PersonId,
    work: (list: OwnList) => Promise<T>,
  ): Promise<{ result: T; isRead: boolean }> {
    const { store, syncs } = this.deps;
    const { connection, listId } = store.setups.of(person);
    if (connection === undefined || listId === undefined) {
      throw new ListsError('disconnected', 'There is no list to change');
    }
    let result: T;
    try {
      result = await work({ grant: connection, listId });
    } finally {
      // Also after a failure, because the answer to a change that was made can be lost.
      await syncs.syncList(person);
    }
    return { result, isRead: store.syncs.state(person).opmlWomp === undefined };
  }

  private feed(person: PersonId, feedId: number): FollowedFeed | undefined {
    return this.deps.store.posts.followedFeeds(person).find(({ id }) => id === feedId);
  }

  private ownFolderId(person: PersonId, title: string): string | undefined {
    const folders = this.deps.store.syncs.list(person)?.folders ?? [];
    return folders.find((folder) => folder.title === title)?.id;
  }

  /** A folder of an included list would be there again at once. */
  private refuseIncludedFolder(person: PersonId, title: string): void {
    const isIncluded = this.deps.store.posts
      .followedFeeds(person)
      .some(({ folders }) =>
        folders.some((folder) => folder.title === title && folder.includedFrom !== null),
      );
    if (isIncluded) throw new EditRefusedError(INCLUDED);
  }
}

const INCLUDED =
  'This comes from another list that your list includes, so it can only be changed there.';

/** OpmlWomp's id of a feed in the person's own list. */
function ownIdOf({ listFeedId }: FollowedFeed): string {
  if (listFeedId === null) throw new EditRefusedError(INCLUDED);
  return listFeedId;
}
