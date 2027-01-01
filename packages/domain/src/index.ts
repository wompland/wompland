// The types and interfaces womps share. See ../README.md for what belongs here.

/** An absolute URL. Brand a string as a `Url` only after checking it parses. */
export type Url = string & { readonly __brand: 'Url' };

export interface HtmlDocument {
  url: Url;
  html: string;
}

export interface MarkdownDocument {
  url?: Url;
  markdown: string;
}

export interface TextDocument {
  url?: Url;
  text: string;
}

export interface XmlDocument {
  url?: Url;
  xml: string;
}

export interface FeedItem {
  title?: string;
  link?: Url;
  id?: string;
  summary?: string;
  published?: string;
}

export interface Rss2Feed {
  title: string;
  link: Url;
  description: string;
  items: FeedItem[];
}

export interface AtomFeed {
  title: string;
  id: string;
  link?: Url;
  updated: string;
  items: FeedItem[];
}

/** One line of an OPML subscription list. */
export interface Subscription {
  title: string;
  feedUrl: Url;
  siteUrl?: Url;
}

export interface OpmlSubscriptionList {
  title: string;
  subscriptions: Subscription[];
}

/** An OPML list a person has published, as one womp offers it to another. */
export interface PublishedOpmlList {
  title: string;
  /** Unique among the person's published documents, and fit for a URL. */
  slug: string;
  url: Url;
  /** Whether only its owner and the womps it is shared with can read it. Left out, it is public. */
  private?: boolean;
}

/** One of a person's lists at OpmlWomp, in its API. See apps/opmlwomp/docs/API.md. */
export interface OpmlListSummary {
  /** Never changes. The slug and the address do when the person or their username is renamed. */
  id: string;
  title: string;
  slug: string;
  /** Where it is published. */
  url: Url;
  /** When the list or anything in it last changed, in ISO 8601. */
  updatedAt: string;
  feedCount: number;
  /** Whether its address answers only its owner and the womps in `sharedWith`. */
  private: boolean;
  /** The womps that may read it while it is private. They stay when it is made public. */
  sharedWith: SharedWithWomp[];
}

/** A womp that the owner of a list lets read it. */
export interface SharedWithWomp {
  name: string;
  /** Its address, which names it when a list is shared. */
  url: Url;
}

/** A list with everything in it, each part by title. */
export interface OpmlListContents extends OpmlListSummary {
  folders: OpmlListFolder[];
  feeds: OpmlListFeed[];
  /** Other lists it includes. Readers fetch their feeds from `url`. */
  includes: OpmlListInclude[];
}

/** A folder keeps its id when it is renamed. No two in a list have the same title. */
export interface OpmlListFolder {
  id: string;
  title: string;
}

/** A feed keeps its id when it is renamed or moved. No two in a list have the same `feedUrl`. */
export interface OpmlListFeed extends Subscription {
  id: string;
  description?: string;
  /** Null when it is in no folder. */
  folderId: string | null;
}

export interface OpmlListInclude {
  id: string;
  title: string;
  url: Url;
}

/** A folder of the list by id, or by title, which makes the folder when the list has none. */
export type FolderChoice = { id: string } | { title: string };

export interface NewOpmlList {
  title: string;
  /** Made from the title when it is left out. */
  slug?: string;
  /** A list is public when this is left out. */
  private?: boolean;
}

/** Asks OpmlWomp to let another womp read a list, also while it is private. */
export interface NewOpmlListShare {
  /** The address of that womp, such as `https://river.wompland.com`. */
  url: string;
}

export interface NewOpmlListFeed {
  /** Any web address: of a feed, of a site that has one, or of another list. */
  address: string;
  /** For the feed, not for another list. */
  folder?: FolderChoice;
}

/** What to change about a feed. What is left out stays. */
export interface OpmlListFeedChanges {
  title?: string;
  /** Null takes it out of its folder. */
  folder?: FolderChoice | null;
}

/** What came of adding an address to a list. */
export type OpmlListAddition =
  /** `filed` is a feed the list had in no folder, and now has in one. `kept` changed nothing. */
  | { kind: 'feed'; outcome: 'added' | 'filed' | 'kept'; feed: OpmlListFeed }
  | { kind: 'include'; outcome: 'added' | 'kept'; include: OpmlListInclude }
  /** Nothing was added, because there are several feeds. Add one by its `feedUrl`. */
  | { kind: 'choices'; choices: Subscription[] };

/** Why OpmlWomp's API did not do what it was asked. */
export interface OpmlListRefusal {
  error:
    | 'invalid-request'
    | 'no-such-list'
    | 'no-such-feed'
    | 'no-such-folder'
    /** The slug of a list, or the title of a folder. */
    | 'taken'
    | 'list-full'
    /** Nothing to add was found at the address. */
    | 'nothing-found'
    /** The address is the list's own. */
    | 'includes-itself'
    /** OpmlWomp cannot share lists with the womp at that address. */
    | 'unknown-womp'
    | 'too-large'
    | 'failed';
  /** In words for the person. */
  message: string;
}

/**
 * A place in another womp that uses one of a person's OpmlWomp lists. `GET /shared/list-uses` there
 * answers with `{ uses: ListUse[] }`.
 */
export interface ListUse {
  /** What the person knows it by, when the womp can use a list in more than one place. */
  title?: string;
  /** Its page. */
  url: Url;
  /** The list, by OpmlWomp's id or by the address it is published at. */
  list: { id: string } | { url: Url };
}

/** One of a person's rivers at RiverWomp, in its API. See apps/riverwomp/docs/API.md. */
export interface RiverSummary {
  /** Never changes. The address does when its slug or its owner's username does. */
  id: string;
  title: string;
  /** Its page. A private river's page opens only for its owner. */
  url: Url;
  /** The address of the OPML list it shows. */
  listUrl: string;
  /** Whether only its owner and the womps acting for them can see it. A river of a private list is. */
  private: boolean;
  /** How RiverWomp last read the list. */
  list: RiverListReading;
  /** The womp that made it, or null when the person did. */
  madeBy: { name: string } | null;
  /** Whether the womp that asks may remove it: it made it, and the river is still private. */
  removable: boolean;
}

/** Whether RiverWomp can read a river's list, and in `message` why not, in words for the person. */
export type RiverListReading =
  | { state: 'read' }
  /** RiverWomp has not read it yet. */
  | { state: 'unread' }
  /**
   * OpmlWomp has no list there that RiverWomp may read for this person: it does not exist, or it
   * is private and not shared with RiverWomp, or it is someone else's. Its posts are not shown.
   */
  | { state: 'not-found'; message: string }
  /** Something else went wrong, which may pass. What RiverWomp read before is still shown. */
  | { state: 'failed'; message: string };

export interface NewRiver {
  /** The address of an OPML list. */
  listUrl: string;
  /** The list's own title when it is left out. */
  title?: string;
  description?: string;
}

/** Why RiverWomp's API did not do what it was asked. */
export interface RiverRefusal {
  error:
    | 'invalid-request'
    | 'no-such-river'
    /** The person made the river, or another womp did, or it is public now. */
    | 'not-removable'
    | 'too-large'
    | 'failed';
  /** In words for the person. */
  message: string;
}

/**
 * Tells a womp that a list it may read has changed, or that it may now read it or no longer
 * may. It says nothing of what changed: the womp asks for the list again. OpmlWomp sends it to
 * RiverWomp's `POST /api/list-changes`. See docs/authorization.md.
 */
export interface ListChangeNotice {
  /** The list's address. */
  url: Url;
}

/**
 * What RiverWomp's API says about the feeds of one of a person's rivers. Every date in it is
 * in ISO 8601.
 */
export interface RiverFeeds {
  /** When RiverWomp last read the list. Null when it never has, and then `feeds` says nothing. */
  checkedAt: string | null;
  /** Why the list cannot be read now, in words for the person. */
  error: string | null;
  /** Every feed of the list, with those of the lists it includes. */
  feeds: RiverFeed[];
}

export interface RiverFeed {
  /** Stays the same when the feed moves by a permanent redirect. */
  id: number;
  /** Where it is now. */
  url: Url;
  /** Addresses it was known by. The list may still name one of them. */
  formerUrls: Url[];
  title: string;
  siteUrl: Url | null;
  folders: RiverFeedFolder[];
  /** Why the feed cannot be read now. */
  error: string | null;
}

/** A folder a feed is in. A feed that comes from an included list is always in at least one. */
export interface RiverFeedFolder {
  title: string;
  /** The address of the included list that puts the feed here. Null when the list itself does. */
  includedFrom: Url | null;
}

/** What was added, changed or dropped in a river since a cursor. */
export interface RiverPostPage {
  /** The oldest change first. */
  posts: SyncedPost[];
  /** The ids of posts RiverWomp no longer keeps. */
  removed: number[];
  /** Where the next page starts, also when there is no more now. */
  cursor: string;
  more: boolean;
}

/** A feed and a guid say which post it is. A post that RiverWomp deleted and met again has a new id. */
export interface SyncedPost {
  id: number;
  feedId: number;
  guid: string;
  title: string | null;
  author: string | null;
  link: Url | null;
  /** Sanitized by RiverWomp. */
  contentHtml: string;
  enclosure: PostEnclosure | null;
  publishedAt: string;
  /** When RiverWomp first had it. */
  receivedAt: string;
  updatedAt: string;
}

export interface PostEnclosure {
  url: Url;
  type: string | null;
  /** In bytes. */
  length: number | null;
}

/**
 * What a womp says about itself, for an admin of AuthWomp to approve. The names are those of
 * OAuth client metadata (RFC 7591). See docs/app-registration.md.
 */
export interface ClientDocument {
  client_id: string;
  client_name: string;
  /** Its home page. */
  client_uri: string;
  logo_uri?: string;
  /** Where a sign-in may go back to. */
  redirect_uris: string[];
  /** Everything the womp asks for, separated by spaces. */
  scope: string;
  /** The API it offers other womps. */
  wompland_api?: DestinationName;
  /** The keys that it may prove itself with at AuthWomp, in place of a secret. Only public halves. */
  jwks?: { keys: ClientPublicKey[] };
}

/** The public half of a womp's own key, as a JSON Web Key (RFC 7517) for ES256. */
export interface ClientPublicKey {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  kid?: string;
  alg?: 'ES256';
  use?: 'sig';
}

/** A womp that accepts tokens from other womps. */
export type DestinationName =
  'opmlwomp' | 'tubewomp' | 'riverwomp' | 'readerwomp' | 'sitewomp' | 'pinwomp';

/** What a womp may do at another one for a person. See docs/authorization.md. */
export type PersonScope =
  | 'opmlwomp.titles.read'
  | 'opmlwomp.lists.read'
  | 'opmlwomp.lists.write'
  | 'opmlwomp.lists.share'
  | 'tubewomp.titles.read'
  | 'riverwomp.list-uses.read'
  | 'riverwomp.rivers.read'
  | 'riverwomp.rivers.write'
  | 'readerwomp.list-uses.read'
  | 'sitewomp.sites.read'
  | 'sitewomp.sites.write'
  | 'pinwomp.pins.read'
  | 'pinwomp.pins.write';

/** What a womp may do at another one as itself, which is never enough to read a person's data. */
export type AppScope =
  | 'opmlwomp.shared-lists.read'
  | 'riverwomp.lists.notify'
  /** AuthWomp itself accepts this one. */
  | 'authwomp.people.email';

/** One thing a token allows at one destination. */
export type WompScope = PersonScope | AppScope;
