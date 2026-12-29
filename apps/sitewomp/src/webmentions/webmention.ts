import { createHash } from 'node:crypto';

import { hashOf } from '../hash.ts';

export const WEBMENTION_KINDS = ['reply', 'like', 'repost', 'mention'] as const;
export type WebmentionKind = (typeof WEBMENTION_KINDS)[number];
/** What its author did, before the page that it is about. */
export const KIND_VERBS: Record<WebmentionKind, string> = {
  reply: 'replied to',
  like: 'liked',
  repost: 'reposted',
  mention: 'mentioned',
};

/** What a page says about a page of a site. All of it is someone else's words, in plain text. */
export interface Mention {
  kind: WebmentionKind;
  /** `url` is empty when the page does not say it. */
  author: { name: string; url: string };
  /** Empty for a like and a repost. */
  text: string;
  /** When it was published, as an ISO date. Empty when the page does not say it. */
  published: string;
}

export interface Webmention {
  id: string;
  /** The address of the page that says it. */
  source: string;
  /** The page of the site that it is about, as 11ty-mdweb names it, such as `/2026/09/hello/`. */
  permalink: string;
  kind: WebmentionKind;
  author: Mention['author'];
  text: string;
  /** When it was published, or else when it came. */
  submitted: string;
}

/** Geekity CMS makes the same one, so that it knows a webmention that is sent again. */
export const webmentionId = (source: string, permalink: string) =>
  createHash('sha256').update(`${source} ${permalink}`).digest('hex').slice(0, 16);

/** Changes with what readers would see. */
export const versionOf = ({ kind, author, text }: Webmention) =>
  hashOf(JSON.stringify([kind, author.name, author.url, text]));

/** The same address, which cannot end a link in the Markdown version of a page. */
export const markdownSafe = (address: string) =>
  address.replaceAll('(', '%28').replaceAll(')', '%29');
