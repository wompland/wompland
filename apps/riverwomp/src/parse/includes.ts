import type { OpmlEntry, OpmlOutline, ParsedOpml } from '../types.ts';

/** Levels of include below a list: the list's own includes are level 1. */
export const MAX_INCLUDE_DEPTH = 3;
/** Includes read per list. Each is a sequential fetch inside the list's refresh. */
export const MAX_INCLUDES = 50;

export type SkipReason = 'already included' | 'too deep' | 'over the limit';

/** An included document, or null when it has never been read successfully. */
export type LoadInclude = (url: string) => Promise<ParsedOpml | null>;

export interface FlatList {
  /** Feeds of the list and its includes, in document order, first copy of a URL wins. */
  outlines: OpmlOutline[];
  /** Includes read, in the order they were read. */
  included: string[];
  skipped: { url: string; reason: SkipReason }[];
}

/**
 * Replaces each include, at its place in document order, with the feeds of the
 * document it names, depth first. Each document is read once, so a loop ends where
 * it comes back to a document already read, the list itself included.
 */
export async function flattenList(
  list: { url: string; opml: ParsedOpml },
  load: LoadInclude,
): Promise<FlatList> {
  const walk = new Walk(load, list.url);
  await walk.entries(list.opml.entries, 1);
  return walk.result();
}

class Walk {
  private readonly load: LoadInclude;
  /** By `URL.href`, the form the parser gives include URLs in. */
  private readonly visited: Set<string>;
  private readonly outlines = new Map<string, OpmlOutline>();
  private readonly included: string[] = [];
  private readonly skipped: FlatList['skipped'] = [];

  constructor(load: LoadInclude, listUrl: string) {
    this.load = load;
    this.visited = new Set([new URL(listUrl).href]);
  }

  async entries(entries: OpmlEntry[], depth: number): Promise<void> {
    for (const entry of entries) {
      if (entry.kind === 'include') await this.include(entry.url, depth);
      else if (!this.outlines.has(entry.outline.xmlUrl))
        this.outlines.set(entry.outline.xmlUrl, entry.outline);
    }
  }

  result(): FlatList {
    const { included, skipped } = this;
    return { outlines: [...this.outlines.values()], included, skipped };
  }

  private async include(url: string, depth: number): Promise<void> {
    const reason = this.skipReason(url, depth);
    if (reason) {
      this.skipped.push({ url, reason });
      return;
    }
    this.visited.add(url);
    this.included.push(url);
    const document = await this.load(url);
    if (document) await this.entries(document.entries, depth + 1);
  }

  private skipReason(url: string, depth: number): SkipReason | undefined {
    if (this.visited.has(url)) return 'already included';
    if (depth > MAX_INCLUDE_DEPTH) return 'too deep';
    if (this.included.length >= MAX_INCLUDES) return 'over the limit';
    return undefined;
  }
}
