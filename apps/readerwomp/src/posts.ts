import type { PostEnclosure, RiverFeedFolder, Url } from '@wompland/domain';

/** A post, with what one person did with it. */
export interface Post {
  /** A whole number below 2^53 that never changes and is never used for another post. */
  id: number;
  feedId: number;
  title: string | null;
  author: string | null;
  link: Url | null;
  /** Sanitized by RiverWomp. Still markup that strangers wrote. */
  contentHtml: string;
  enclosure: PostEnclosure | null;
  publishedAt: Date;
  /** When ReaderWomp first had it for this person. */
  receivedAt: Date;
  isRead: boolean;
  isStarred: boolean;
}

/** What a person did with a post. */
export type PostState = Pick<Post, 'id' | 'isRead' | 'isStarred'>;

/** Where posts come from. Folders are known by title, because no two have the same. */
export type PostScope =
  { kind: 'everything' } | { kind: 'feed'; feedId: number } | { kind: 'folder'; title: string };

export interface PostSelection {
  view: 'unread' | 'starred' | 'all';
  scope: PostScope;
}

/** Where a page of posts ended. */
export interface PostPosition {
  publishedAt: Date;
  id: number;
}

export interface PostPageRequest extends PostSelection {
  /** By publication date. */
  order: 'newest' | 'oldest';
  limit: number;
  /** The `next` of the page before. */
  after?: PostPosition | undefined;
}

export interface PostPage {
  posts: Post[];
  /** Undefined on the last page. */
  next: PostPosition | undefined;
  /** When the newest post that ReaderWomp has arrived. “Mark all read” up to here leaves later ones alone. */
  until: Date;
}

export interface PostIdsRequest extends PostSelection {
  /** Only posts that ReaderWomp first had at this moment or later. */
  receivedSince?: Date | undefined;
  /** Only ids below this one, to go on after a page. */
  before?: number | undefined;
  /** Every id without it. */
  limit?: number | undefined;
}

/** A feed the person follows. */
export interface FollowedFeed {
  /** ReaderWomp's own number, which stays with the feed when it moves, or leaves and comes back. */
  id: number;
  url: Url;
  title: string;
  siteUrl: Url | null;
  folders: RiverFeedFolder[];
  /** Why RiverWomp cannot read it now. */
  error: string | null;
  /** Its id in OpmlWomp's list. Null when only an included list has it, so it cannot be changed here. */
  listFeedId: string | null;
  /** RiverWomp's id for it. Null until RiverWomp has it. */
  riverFeedId: number | null;
  unread: number;
}

export interface FollowedFolder {
  title: string;
  /** Its id in OpmlWomp's list. Null when it is there only for an included list. */
  listFolderId: string | null;
  unread: number;
}

export interface Subscriptions {
  /** By title. */
  feeds: FollowedFeed[];
  /** By title, with the list's empty ones. */
  folders: FollowedFolder[];
  unread: number;
}
