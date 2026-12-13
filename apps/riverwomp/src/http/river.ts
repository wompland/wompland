import type { RiverRow } from '../db/river-rows.ts';
import type { Enclosure, FeedRecord, IsoDate, ItemRecord } from '../types.ts';

type Sectioned = Pick<ItemRecord, 'feedUrl' | 'whenReceived'>;

/**
 * Bytes of body one river response carries, as JSON. Newest first, an item past them
 * is sent as though it had no body, so 300 items with bodies at the stored limit make
 * a response of a few MB, not 40. A river of real feeds sends a tenth of this.
 */
export const RIVER_BODY_BYTES = 4 * 1024 * 1024;

export interface RiverSection<Item extends Sectioned = ItemRecord> {
  feedUrl: string;
  /** The first item's `whenReceived`. */
  whenReceived: IsoDate;
  items: Item[];
}

/**
 * Splits newest-first items into runs from one feed, as feedland.com does. Neighbouring
 * sections never share a feed, but one feed can head several sections.
 */
export function sectionRiver<Item extends Sectioned>(items: readonly Item[]): RiverSection<Item>[] {
  const sections: RiverSection<Item>[] = [];
  let current: RiverSection<Item> | undefined;
  for (const item of items) {
    if (current?.feedUrl !== item.feedUrl) {
      current = { feedUrl: item.feedUrl, whenReceived: item.whenReceived, items: [] };
      sections.push(current);
    }
    current.items.push(item);
  }
  return sections;
}

/**
 * River's own river: everything `<river-river>` shows, in one response. Each feed
 * that heads a section is described once, and each item comes with its body built.
 */
export interface RiverView {
  feeds: Record<string, RiverFeed>;
  sections: { feedUrl: string; items: RiverItem[] }[];
}

/** As stored: the title and description are HTML-safe text. */
export interface RiverFeed {
  title?: string;
  link?: string;
  description?: string;
  pubDate?: IsoDate;
}

export interface RiverItem {
  id: number;
  /** When River last stored a change to the item, which riverviewer.js shows. */
  whenUpdated: IsoDate;
  link?: string;
  /** Markup `renderItem` built, or text. */
  body: string;
  enclosure?: Pick<Enclosure, 'url' | 'type'>;
}

export interface RiverSource {
  items: readonly RiverRow[];
  /** The list's feeds: those heading a section are described. */
  feeds: readonly FeedRecord[];
}

/** Reads stored bodies only: nothing here renders, parses or sanitizes markup. */
export function riverView({ items, feeds }: RiverSource): RiverView {
  const sections = sectionRiver(withinBodyBytes(items)).map(({ feedUrl, items: run }) => ({
    feedUrl,
    items: run.map((item) => riverItem(item, item.body ?? pendingBody(item))),
  }));
  const heading = new Set(sections.map((section) => section.feedUrl));
  const described = feeds.filter((feed) => heading.has(feed.feedUrl));
  return {
    feeds: Object.fromEntries(described.map((feed) => [feed.feedUrl, riverFeed(feed)])),
    sections,
  };
}

/** Newest-first items, each with its body while the bodies so far fit RIVER_BODY_BYTES. */
function withinBodyBytes(items: readonly RiverRow[]): RiverRow[] {
  let room = RIVER_BODY_BYTES;
  return items.map((item) => {
    const { body, ...withoutBody } = item;
    if (body === undefined) return item;
    if (room >= 0) room -= Buffer.byteLength(JSON.stringify(body));
    return room >= 0 ? item : withoutBody;
  });
}

function riverFeed({ title, link, description, pubDate }: FeedRecord): RiverFeed {
  return withoutEmpty({ title, link, description, pubDate: pubDate ?? undefined });
}

function riverItem(item: RiverRow, body: string): RiverItem {
  const { id, whenUpdated, link, enclosure } = item;
  const media = enclosure && withoutEmpty({ url: enclosure.url, type: enclosure.type });
  return withoutEmpty({ id, whenUpdated, link, body, enclosure: media });
}

/**
 * Stands in for a body past the response's room for bodies, and for the body of a row
 * that could not be rendered. Cut short, tags dropped, and nothing left that could
 * open one.
 */
function pendingBody({ title, preview }: RiverRow): string {
  if (title === undefined) return `<div class="divSingularItem">${pendingText(preview)}</div>`;
  return `<div class="divTitledItem"><div class="divTitle">${pendingText(title)}</div></div>`;
}

const pendingText = (markup: string): string =>
  markup.replace(/<[^>]*>/g, '').replace(/[<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Absent, empty and null fields are all left out, so each reads as absent. */
function withoutEmpty<T extends object>(record: T): T {
  const kept = Object.entries(record).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );
  return Object.fromEntries(kept) as T;
}
