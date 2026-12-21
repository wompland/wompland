import type { ListFolder, ListMember, OpmlEntry, OpmlOutline, ParsedOpml } from '../types.ts';
import { folderTitle } from './folder-title.ts';

/** Levels of include below a list: the list's own includes are level 1. */
export const MAX_INCLUDE_DEPTH = 3;
/**
 * Includes followed per list. Each document is a sequential fetch inside the list's
 * refresh, the first time. One included in several folders counts once in each.
 */
export const MAX_INCLUDES = 50;

export type SkipReason = 'already included' | 'too deep' | 'over the limit';

/** An included document, or null when it has never been read successfully. */
export type LoadInclude = (url: string) => Promise<ParsedOpml | null>;

export interface FlatList {
  /** Feeds of the list and its includes, in document order, first copy of a URL wins. */
  outlines: ListMember[];
  /** Includes read, in the order they were read. */
  included: string[];
  skipped: { url: string; reason: SkipReason }[];
}

/**
 * Replaces each include, at its place in document order, with the feeds of the
 * document it names, depth first. An include outside any folder is one, and all it
 * brings is in the folder the include is in, or is. Each document is loaded once and
 * read once for each folder, so a loop ends where it comes back to a document already
 * read, the list itself included.
 */
export async function flattenList(
  list: { url: string; opml: ParsedOpml },
  load: LoadInclude,
): Promise<FlatList> {
  const walk = new Walk(load, list.url);
  await walk.entries(list.opml.entries, { depth: 1 });
  return walk.result();
}

/** A folder of the list, and the documents read into it so far. */
interface Folder extends ListFolder {
  documents: Set<string>;
}

/** Where a document's entries go: below this many includes, and into this folder. */
interface Place {
  depth: number;
  folder?: Folder;
}

type Feed = Extract<OpmlEntry, { kind: 'feed' }>;
type Include = Extract<OpmlEntry, { kind: 'include' }>;

/** Documents are known by `URL.href`, the form the parser gives include URLs in. */
class Walk {
  private readonly load: LoadInclude;
  private readonly listUrl: string;
  private readonly documents = new Map<string, ParsedOpml | null>();
  private readonly folders = new Map<string, Folder>();
  private readonly feeds = new Map<string, { outline: OpmlOutline; folders: Set<Folder> }>();
  private readonly skipped: FlatList['skipped'] = [];
  private followed = 0;

  constructor(load: LoadInclude, listUrl: string) {
    this.load = load;
    this.listUrl = new URL(listUrl).href;
  }

  async entries(entries: OpmlEntry[], place: Place): Promise<void> {
    for (const entry of entries) {
      if (entry.kind === 'include') await this.include(entry, place);
      else this.feed(entry, place.folder);
    }
  }

  result(): FlatList {
    return {
      outlines: [...this.feeds.values()].map(({ outline, folders }) => member(outline, folders)),
      included: [...this.documents.keys()],
      skipped: this.skipped,
    };
  }

  private feed({ outline, folder: title }: Feed, within: Folder | undefined): void {
    const feed = this.feeds.get(outline.xmlUrl) ?? { outline, folders: new Set() };
    this.feeds.set(outline.xmlUrl, feed);
    if (within) feed.folders.add(within);
    else if (title !== undefined) feed.folders.add(this.folderTitled(title));
  }

  private async include(include: Include, { depth, folder }: Place): Promise<void> {
    const { url } = include;
    const reason = this.skipReason(url, depth);
    if (reason) {
      this.skipped.push({ url, reason });
      return;
    }
    const document = await this.document(url);
    const into = folder ?? this.folderTitled(include.folder ?? titleOf(url, document));
    if (into.documents.has(url)) {
      this.skipped.push({ url, reason: 'already included' });
      return;
    }
    into.documents.add(url);
    this.followed++;
    if (document) await this.entries(document.entries, { depth: depth + 1, folder: into });
  }

  private skipReason(url: string, depth: number): SkipReason | undefined {
    if (url === this.listUrl) return 'already included';
    if (depth > MAX_INCLUDE_DEPTH) return 'too deep';
    if (this.followed >= MAX_INCLUDES) return 'over the limit';
    return undefined;
  }

  private async document(url: string): Promise<ParsedOpml | null> {
    const read = this.documents.get(url);
    if (read !== undefined) return read;
    const document = await this.load(url);
    this.documents.set(url, document);
    return document;
  }

  private folderTitled(title: string): Folder {
    const folder = this.folders.get(title) ?? {
      title,
      position: this.folders.size,
      documents: new Set(),
    };
    this.folders.set(title, folder);
    return folder;
  }
}

/** What an include without a title of its own is called. */
const titleOf = (url: string, document: ParsedOpml | null): string =>
  folderTitle(document?.head.title) ?? new URL(url).hostname;

function member(outline: OpmlOutline, folders: Set<Folder>): ListMember {
  if (folders.size === 0) return outline;
  return { ...outline, folders: [...folders].map(({ title, position }) => ({ title, position })) };
}
