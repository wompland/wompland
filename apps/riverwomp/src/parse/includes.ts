import type { Url } from '@wompland/domain';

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
  /** The folders each feed URL is in, and what put it there. */
  places: Map<string, FeedPlace[]>;
}

/** A folder of the list that a feed is in. */
export interface FeedPlace {
  title: string;
  /** The list's own include that brings the feed there, or null when the list names it itself. */
  includedFrom: Url | null;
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

/** Where a document's entries go: below this many includes, and what the list's own include says. */
interface Place {
  depth: number;
  included?: { folder: Folder; from: Url };
}

interface Membership {
  folder: Folder;
  includedFrom: Url | null;
}

type Feed = Extract<OpmlEntry, { kind: 'feed' }>;
type Include = Extract<OpmlEntry, { kind: 'include' }>;

/** Documents are known by `URL.href`, the form the parser gives include URLs in. */
class Walk {
  private readonly load: LoadInclude;
  private readonly listUrl: string;
  private readonly documents = new Map<string, ParsedOpml | null>();
  private readonly folders = new Map<string, Folder>();
  private readonly feeds = new Map<string, { outline: OpmlOutline; memberships: Membership[] }>();
  private readonly skipped: FlatList['skipped'] = [];
  private followed = 0;

  constructor(load: LoadInclude, listUrl: string) {
    this.load = load;
    this.listUrl = new URL(listUrl).href;
  }

  async entries(entries: OpmlEntry[], place: Place): Promise<void> {
    for (const entry of entries) {
      if (entry.kind === 'include') await this.include(entry, place);
      else this.feed(entry, place);
    }
  }

  result(): FlatList {
    return {
      outlines: [...this.feeds.values()].map(member),
      included: [...this.documents.keys()],
      skipped: this.skipped,
      places: new Map(
        [...this.feeds].map(([url, { memberships }]) => [url, memberships.map(placeOf)]),
      ),
    };
  }

  private feed({ outline, folder: title }: Feed, { included }: Place): void {
    const feed = this.feeds.get(outline.xmlUrl) ?? { outline, memberships: [] };
    this.feeds.set(outline.xmlUrl, feed);
    if (included) {
      feed.memberships.push({ folder: included.folder, includedFrom: included.from });
    } else if (title !== undefined) {
      feed.memberships.push({ folder: this.folderTitled(title), includedFrom: null });
    }
  }

  private async include(include: Include, { depth, included }: Place): Promise<void> {
    const { url } = include;
    const reason = this.skipReason(url, depth);
    if (reason) {
      this.skipped.push({ url, reason });
      return;
    }
    const document = await this.document(url);
    const into = included?.folder ?? this.folderTitled(include.folder ?? titleOf(url, document));
    if (into.documents.has(url)) {
      this.skipped.push({ url, reason: 'already included' });
      return;
    }
    into.documents.add(url);
    this.followed++;
    if (!document) return;
    const from = included?.from ?? (url as Url);
    await this.entries(document.entries, { depth: depth + 1, included: { folder: into, from } });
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

const placeOf = ({ folder, includedFrom }: Membership): FeedPlace => ({
  title: folder.title,
  includedFrom,
});

function member(feed: { outline: OpmlOutline; memberships: Membership[] }): ListMember {
  const { outline, memberships } = feed;
  const folders = new Set(memberships.map(({ folder }) => folder));
  if (folders.size === 0) return outline;
  return { ...outline, folders: [...folders].map(({ title, position }) => ({ title, position })) };
}
