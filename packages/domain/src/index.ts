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
export type DestinationName = 'opmlwomp' | 'tubewomp' | 'riverwomp';

/** What a womp may do at another one for a person. See docs/authorization.md. */
export type PersonScope =
  | 'opmlwomp.titles.read'
  | 'opmlwomp.lists.read'
  | 'opmlwomp.lists.write'
  | 'opmlwomp.lists.share'
  | 'tubewomp.titles.read'
  | 'riverwomp.rivers.read'
  | 'riverwomp.rivers.write';

/** What a womp may do at another one as itself, which is never enough to read a person's data. */
export type AppScope = 'opmlwomp.shared-lists.read' | 'riverwomp.lists.notify';

/** One thing a token allows at one destination. */
export type WompScope = PersonScope | AppScope;
