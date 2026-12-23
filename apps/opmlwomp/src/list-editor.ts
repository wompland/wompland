import type { FolderChoice, Url } from '@wompland/domain';
import type { RssCloud } from '@wompland/rsscloud';

import type { Config } from './config.ts';
import type {
  AddOutcome,
  List,
  ListedFeed,
  ListedFolder,
  ListedInclude,
  ListRepository,
} from './db/lists.ts';
import type { Store } from './db/store.ts';
import type { UsernameRepository } from './db/usernames.ts';
import type { Discovery, FoundFeed } from './discover/discover.ts';
import type { ListDraft } from './list-draft.ts';
import { listPath, parseListPath } from './list-path.ts';
import type { OpmlInclude, OpmlList } from './opml/opml-list.ts';
import { wompsReading, type NotifyWomp, type SharingWomp } from './sharing.ts';
import { cleanTitle, type Feed } from './subscription.ts';
import { webUrl } from './web-url.ts';

/** What is behind an address a person typed, or a `DiscoveryError`. */
export type Discover = (address: string) => Promise<Discovery>;

/** A title with nothing in it that shows. */
export class BlankTitleError extends Error {
  constructor() {
    super('Enter a title.');
  }
}

/** The address a person gave is that of the list they would add it to. */
export class IncludesItselfError extends Error {
  constructor() {
    super('That is this list’s own address. A list cannot include itself.');
  }
}

/** An address to add to a list, and the folder for a feed found there. */
export interface ToAdd {
  address: string;
  folder?: FolderChoice | undefined;
}

/** What came of adding an address. With several feeds there, nothing is added and all are given. */
export type Addition =
  | { kind: 'feed'; feedUrl: Url; outcome: AddOutcome }
  | { kind: 'list'; url: Url; outcome: AddOutcome }
  | { kind: 'choices'; feeds: FoundFeed[] };

export interface ListEditorDeps {
  store: Store;
  config: Pick<Config, 'sharingWomps'>;
  discover: Discover;
  rssCloud?: RssCloud | undefined;
  notifyWomp?: NotifyWomp | undefined;
}

/**
 * Changes a person's lists, whether they ask on a page or through another womp, so both go by
 * the same rules. Readers of a list are told of each change to it. Only the womps that a private
 * list is shared with hear of it.
 */
export class ListEditor {
  readonly #lists: ListRepository;
  readonly #usernames: UsernameRepository;
  readonly #discover: Discover;
  readonly #rssCloud: RssCloud | undefined;
  readonly #notifyWomp: NotifyWomp | undefined;
  readonly #readersOf: (list: List) => SharingWomp[];

  constructor({ store, config, discover, rssCloud, notifyWomp }: ListEditorDeps) {
    this.#lists = store.lists;
    this.#usernames = store.usernames;
    this.#discover = discover;
    this.#rssCloud = rssCloud;
    this.#notifyWomp = notifyWomp;
    this.#readersOf = (list) => wompsReading(list, { store, config });
  }

  /** Where the list is published. */
  pathOf({ owner, slug }: List): string {
    return listPath(this.#usernames.publicNameOf(owner), slug);
  }

  update(list: List, draft: ListDraft): void {
    this.#lists.update(list, draft);
    this.#announce(list);
  }

  delete(list: List): void {
    const readers = this.#readersOf(list);
    this.#lists.delete(list);
    this.#notify(readers, list);
  }

  /** The womps it is shared with stay the same. */
  setPrivate(list: List, isPrivate: boolean): void {
    if (list.isPrivate === isPrivate) return;
    this.#lists.setPrivate(list, isPrivate);
    this.#announce(list);
  }

  /** Lets the womp read the list while it is private. Says whether it could not before. */
  share(list: List, womp: SharingWomp): boolean {
    const isNew = this.#lists.share(list, womp.clientId);
    if (isNew) this.#notify([womp], list);
    return isNew;
  }

  stopSharing(list: List, womp: SharingWomp): void {
    if (this.#lists.stopSharing(list, womp.clientId)) this.#notify([womp], list);
  }

  /** Adds the feed or the list behind an address. `origin` is where lists are published. */
  async addFrom(list: List, { address, folder }: ToAdd, origin: string): Promise<Addition> {
    const chosen = cleanChoice(folder);
    // Looking can take seconds, so a folder that is not there is refused first.
    if (chosen !== undefined && 'id' in chosen) this.#lists.getFolder(list, chosen.id);
    const typed = webUrl(address);
    const known = typed && this.#lists.findFeed(list, typed);
    // Adding a feed again then works while its site is down.
    if (known !== undefined) return this.#addOne(list, known, chosen);
    const found = await this.#discover(address);
    // The person may have renamed or deleted the list meanwhile.
    const current = this.#lists.getOwned(list.owner, list.id);
    if (found.kind === 'list') {
      const outcome = this.#include(current, found.include, origin);
      return { kind: 'list', url: found.include.url, outcome };
    }
    const [only, ...others] = found.feeds;
    if (only === undefined || others.length > 0) return { kind: 'choices', feeds: found.feeds };
    return this.#addOne(current, only, chosen);
  }

  addFeeds(list: List, feeds: Feed[], folder?: FolderChoice): AddOutcome {
    return this.#announceOutcome(list, this.#lists.addFeeds(list, feeds, folder));
  }

  /** Adds what the list lacks of an OPML document, and leaves out the list itself. */
  importOpml(list: List, opml: OpmlList, origin: string): AddOutcome {
    const includes = opml.includes.filter((other) => !this.#isAt(list, other, origin));
    return this.#announceOutcome(list, this.#lists.importOpml(list, { ...opml, includes }));
  }

  /** Without a folder, the feed is then in none. */
  editFeed(
    list: List,
    feed: ListedFeed,
    { title, folder }: { title: string; folder: FolderChoice | undefined },
  ): void {
    const change = { title: requiredTitle(title), folder: cleanChoice(folder) };
    this.#announceIf(this.#lists.updateFeed(list, feed, change), list);
  }

  moveToAddress(list: List, feed: ListedFeed, address: Url): void {
    this.#announceIf(this.#lists.updateFeedUrl(list, feed, address), list);
  }

  /** Does nothing when the list has no such feed. */
  removeFeed(list: List, id: string): void {
    this.#announceIf(this.#lists.removeFeed(list, id), list);
  }

  renameInclude(list: List, include: ListedInclude, title: string): void {
    this.#announceIf(this.#lists.renameInclude(list, include, requiredTitle(title)), list);
  }

  removeInclude(list: List, id: string): void {
    this.#announceIf(this.#lists.removeInclude(list, id), list);
  }

  createFolder(list: List, title: string): void {
    this.#lists.createFolder(list, requiredTitle(title));
    this.#announce(list);
  }

  renameFolder(list: List, folder: ListedFolder, title: string): void {
    this.#announceIf(this.#lists.renameFolder(list, folder, requiredTitle(title)), list);
  }

  /** The feeds in it stay in the list. Does nothing when the list has no such folder. */
  deleteFolder(list: List, id: string): void {
    this.#announceIf(this.#lists.deleteFolder(list, id), list);
  }

  #addOne(list: List, feed: Feed, folder: FolderChoice | undefined): Addition {
    return { kind: 'feed', feedUrl: feed.feedUrl, outcome: this.addFeeds(list, [feed], folder) };
  }

  #include(list: List, other: OpmlInclude, origin: string): AddOutcome {
    if (this.#isAt(list, other, origin)) throw new IncludesItselfError();
    return this.#announceOutcome(list, this.#lists.include(list, other));
  }

  /** Whether the list is published at that address, under any name its owner has held. */
  #isAt(list: List, { url }: OpmlInclude, origin: string): boolean {
    const { host, pathname } = new URL(url);
    const named = parseListPath(pathname);
    return (
      host === new URL(origin).host &&
      named?.slug === list.slug &&
      this.#usernames.ownerNamed(named.name) === list.owner
    );
  }

  #announceOutcome(list: List, outcome: AddOutcome): AddOutcome {
    this.#announceIf(outcome.changed, list);
    return outcome;
  }

  #announceIf(changed: boolean, list: List): void {
    if (changed) this.#announce(list);
  }

  /** Reads the list again, because it may have been renamed or made private since `changed` was read. */
  #announce(changed: List): void {
    const list = this.#lists.getOwned(changed.owner, changed.id);
    // The server has a public log, which would show the address of a private list.
    if (!list.isPrivate) this.#rssCloud?.announceChange(this.pathOf(list));
    this.#notify(this.#readersOf(list), list);
  }

  #notify(womps: SharingWomp[], list: List): void {
    for (const womp of womps) this.#notifyWomp?.(womp, this.pathOf(list));
  }
}

/** A title as a list keeps it. Throws a `BlankTitleError` when there is none. */
export function requiredTitle(text: string): string {
  const title = cleanTitle(text);
  if (title === '') throw new BlankTitleError();
  return title;
}

function cleanChoice(folder: FolderChoice | undefined): FolderChoice | undefined {
  if (folder === undefined || 'id' in folder) return folder;
  return { title: requiredTitle(folder.title) };
}
