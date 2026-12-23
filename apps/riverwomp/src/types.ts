/** ISO 8601 timestamp, the only date format stored in the database. */
export type IsoDate = string;

export interface OpmlOutline {
  xmlUrl: string;
  title: string;
  htmlUrl?: string;
  description?: string;
}

/** A folder of a list. Folders with one title are one folder. */
export interface ListFolder {
  /** Plain text on one line. It is not HTML-safe. */
  title: string;
  /** Where the folder comes among the list's folders, from 0. */
  position: number;
}

/** A feed of a list, or of a document it includes, with every folder that names it. */
export interface ListMember extends OpmlOutline {
  /** In document order. Absent when the feed is in none. */
  folders?: ListFolder[];
}

/**
 * An outline River acts on: a feed, or an OPML 2.0 include of another list. `folder` is
 * the title of the folder of its document that it is in. An include outside any folder
 * is one itself, so it has its own title there, or nothing when it has no title.
 */
export type OpmlEntry =
  | { kind: 'feed'; outline: OpmlOutline; folder?: string | undefined }
  | { kind: 'include'; url: string; folder?: string | undefined };

export interface ParsedOpml {
  /** The OPML `<head>` as key/value, namespaced keys kept verbatim (`source:cloud`). */
  head: Record<string, string>;
  /**
   * Feed and include outlines from any depth, in document order. Not deduplicated:
   * `flattenList` merges includes and keeps the first copy of each feed.
   */
  entries: OpmlEntry[];
}

/** An RSS `<cloud>` element, or an OPML `source:cloud` URL split into the same parts. */
export interface CloudEndpoint {
  /** The full pleaseNotify URL. */
  url: string;
  protocol: 'http-post' | 'xml-rpc' | 'soap';
}

export interface Enclosure {
  url: string;
  type?: string;
  length?: number;
}

/**
 * A `<source:outline>` node: each attribute under its lowercased name, child nodes in
 * `subs`. The values are the feed's own, and `src/render/` makes safe markup of them.
 */
export interface OutlineNode {
  [attribute: string]: string | OutlineNode[] | undefined;
  subs?: OutlineNode[];
}

/** An item as the parser read it, every field within its limit in `limits.ts`. */
export interface ParsedItem {
  /** Never empty: the parser falls back to link, then a content hash. */
  guid: string;
  /** HTML-safe text. */
  title?: string;
  link?: string;
  /** Sanitized HTML. */
  description?: string;
  /** The full text, likewise, when the description is not it. River's own pages do not show it. */
  content?: string;
  pubDate?: IsoDate;
  /** Who wrote it, as plain text on one line. It is not HTML-safe. */
  author?: string;
  enclosure?: Enclosure;
  /**
   * The link and enclosure with numeric references such as `&#038;` left as written,
   * when the feed has any. River once stored them so. The guid and the content hash are
   * made from these, so a post stored then is neither new nor changed.
   */
  undecoded?: Pick<ParsedItem, 'link' | 'enclosure'>;
  /** `<source:markdown>` as the feed wrote it. River renders it and never serves it. */
  markdowntext?: string;
  /** `<source:outline>`, likewise. */
  outline?: OutlineNode;
}

export interface ParsedFeed {
  title?: string;
  link?: string;
  description?: string;
  pubDate?: IsoDate;
  cloud?: CloudEndpoint;
  /** WebSub hub and self URLs from `<link rel>` (or JSON Feed `hubs`). */
  hub?: string;
  self?: string;
  items: ParsedItem[];
}

/** What a feed advertises for push, kept from its last full fetch. */
export type FeedPush = Pick<ParsedFeed, 'hub' | 'self' | 'cloud'>;

export type FetchResult =
  | {
      kind: 'ok';
      body: string;
      contentType: string;
      etag?: string;
      lastModified?: string;
      linkHeader?: string;
      /** The last redirect hop's URL. Relative links resolve against it. */
      finalUrl: string;
      /**
       * Where an unbroken run of 301 and 308 redirects from the request URL led, when
       * that is somewhere else. The first other redirect ends the run.
       */
      movedTo?: string;
    }
  | { kind: 'not-modified' }
  /** A 410: the publisher removed the document for good. */
  | { kind: 'gone' }
  | {
      kind: 'error';
      message: string;
      status?: number;
      /** The last redirect hop's URL, for an answer that was an HTTP error. */
      answeredBy?: string;
      /** How long a 429 or 503 asked us to wait, from its `Retry-After`. */
      retryAfterMs?: number;
    };

/** A feed row as the FeedLand clients see it. */
export interface FeedRecord {
  feedUrl: string;
  title: string;
  htmlUrl: string;
  link: string;
  description: string;
  whenCreated: IsoDate;
  whenUpdated: IsoDate | null;
  pubDate: IsoDate | null;
  whenChecked: IsoDate | null;
  ctErrors: number;
  ctConsecutiveErrors: number;
  errorString: string | null;
}

/** Something wrong with an address, which River read as a feed or as a list. */
export type Problem = { url: string; readAs: 'feed' | 'list' } & (
  | {
      kind: 'failing';
      error: string;
      /** How many checks in a row have failed. */
      failures: number;
      /** When the first of them failed, or null when River did not record it. */
      since: IsoDate | null;
    }
  /** It answered 410. `since` is when it began to fail, as above. */
  | { kind: 'gone'; since: IsoDate | null }
  /** A feed that River now keeps under another address. */
  | { kind: 'moved'; movedTo: string }
);

/** An item as the FeedLand clients see it. */
export interface ItemRecord {
  id: number;
  feedUrl: string;
  guid: string;
  title?: string;
  link?: string;
  /** Sanitized HTML. Always a string: riverviewer.js reads `.length` on titleless items. */
  description: string;
  pubDate: IsoDate;
  whenReceived: IsoDate;
  whenUpdated: IsoDate;
  enclosure?: Enclosure;
  likes: [];
  ctLikes: 0;
  metadata: Record<string, never>;
}

export type PushProtocol = 'rsscloud' | 'websub';

/** One push registration, for a list (rssCloud) or a feed (rssCloud or WebSub). */
export interface Subscription {
  resourceUrl: string;
  protocol: PushProtocol;
  /** rssCloud pleaseNotify URL, or the WebSub hub. */
  endpoint: string;
  /** WebSub topic (the feed's self URL); equals resourceUrl for rssCloud. */
  topic: string;
  /** WebSub HMAC secret; empty for rssCloud. */
  secret: string;
  /** When the registration was last confirmed (rssCloud 2xx, WebSub intent verified). */
  whenConfirmed: IsoDate | null;
  /** When it must be renewed by. */
  expiresAt: IsoDate | null;
  /** When River last asked the hub or cloud server for this registration. */
  lastAttemptAt: IsoDate | null;
  lastError: string | null;
}
