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

/** A womp that accepts tokens from other womps. */
export type DestinationName = 'opmlwomp' | 'tubewomp';

/** What a womp may do at another one for a person. See docs/authorization.md. */
export type PersonScope = 'opmlwomp.titles.read' | 'tubewomp.titles.read';

/** What a womp may do at another one as itself, which is never enough to read a person's data. */
export type AppScope = 'opmlwomp.shared-lists.read';

/** One thing a token allows at one destination. */
export type WompScope = PersonScope | AppScope;
