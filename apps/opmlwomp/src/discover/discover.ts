import type { Subscription, Url } from '@wompland/domain';

import type { OpmlInclude } from '../opml/opml-list.ts';
import { NotOpmlError, readOpml } from '../opml/read-opml.ts';
import { titleOrHost } from '../subscription.ts';
import { webUrl } from '../web-url.ts';
import { rootName } from '../xml.ts';
import {
  RefusedError,
  UnreachableError,
  type LoadDocument,
  type LoadedDocument,
} from './document.ts';
import { findFeedLinks } from './feed-links.ts';
import { readFeed, type FeedFormat } from './read-feed.ts';
import { channelOfVideo, youtubeSources, type YouTubeSource } from './youtube.ts';

export interface FoundFeed extends Subscription {
  format: FeedFormat;
}

/** Why no feed was found, in words for the person who gave the address. */
export class DiscoveryError extends Error {}

/** A page can name a feed for each tag or language; past this many, the rest are left out. */
const MAX_LINKS = 20;

/** What is behind an address: feeds, or an OPML list, which can be included whole. */
export type Discovery =
  { kind: 'feeds'; feeds: FoundFeed[] } | { kind: 'list'; include: OpmlInclude };

/**
 * Finds what is behind an address. One that is an OPML list or a feed is the answer.
 * Otherwise it is the feeds the page names in its `<link>` tags, or, when it names
 * none, those of the site's front page. Every feed given has been read, so a broken
 * link is never offered. Throws a `DiscoveryError` when there is nothing.
 */
export async function discover(address: string, load: LoadDocument): Promise<Discovery> {
  const urls = urlsFor(address);
  const sources = youtubeSources(urls[0]);
  if (sources.length > 0) return { kind: 'feeds', feeds: await youtubeFeeds(sources, load) };
  const { asked, page } = await firstReachable(urls, load);
  const include = asInclude(asked, page);
  if (include !== undefined) return { kind: 'list', include };
  return { kind: 'feeds', feeds: await siteFeeds(asked, page, load) };
}

/** An address typed without a scheme is tried as https, then as http. */
function urlsFor(address: string): [Url, ...Url[]] {
  const text = address.trim().replace(/^feed:(?:\/\/)?/i, '');
  const schemes = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? [''] : ['https://', 'http://'];
  const [first, ...rest] = schemes.flatMap((scheme) => webUrl(scheme + text) ?? []);
  if (first === undefined) {
    throw new DiscoveryError(
      'Enter a web address, such as example.com or https://example.com/feed.',
    );
  }
  return [first, ...rest];
}

/** Gives undefined for a document that is not OPML. */
function asInclude(asked: Url, { ok, body }: LoadedDocument): OpmlInclude | undefined {
  if (!ok || rootName(body) !== 'opml') return undefined;
  try {
    return { title: titleOrHost(readOpml(body).title, asked), url: asked };
  } catch (error) {
    if (error instanceof NotOpmlError) return undefined;
    throw error;
  }
}

async function siteFeeds(
  asked: Url,
  page: LoadedDocument,
  load: LoadDocument,
): Promise<FoundFeed[]> {
  const feeds = await feedsOf(asked, page, load);
  if (feeds.length > 0) return feeds;
  const root = new URL('/', page.url).href as Url;
  if (root !== page.url) {
    const rootFeeds = await load(root).then(
      (rootPage) => feedsOf(root, rootPage, load),
      () => [],
    );
    if (rootFeeds.length > 0) return rootFeeds;
  }
  const host = new URL(page.url).hostname;
  throw new DiscoveryError(
    page.ok
      ? `No feed found at that address or on the front page of ${host}.`
      : `${host} answered with an error (${page.status}), and no feed was found on its front page.`,
  );
}

async function firstReachable(
  urls: [Url, ...Url[]],
  load: LoadDocument,
): Promise<{ asked: Url; page: LoadedDocument }> {
  let isRefused = false;
  for (const asked of urls) {
    try {
      return { asked, page: await load(asked) };
    } catch (error) {
      if (!(error instanceof UnreachableError)) throw error;
      isRefused ||= error instanceof RefusedError;
    }
  }
  const host = new URL(urls[0]).hostname;
  throw new DiscoveryError(
    isRefused
      ? `${host} refused the connection. The address may be right, but some sites block servers like this one.`
      : `Could not reach ${host}. Check the address.`,
  );
}

/** The document itself when it is a feed, or else every feed it links to that can be read. */
async function feedsOf(
  asked: Url,
  document: LoadedDocument,
  load: LoadDocument,
): Promise<FoundFeed[]> {
  const itself = asFeed(asked, document);
  if (itself !== undefined) return [itself];
  const links = findFeedLinks(document.body, document.url).slice(0, MAX_LINKS);
  const feeds = await allFound(links.map((link) => feedAt(link, load)));
  return feeds.map((feed) => ({ ...feed, siteUrl: feed.siteUrl ?? document.url }));
}

async function feedAt(url: Url, load: LoadDocument): Promise<FoundFeed[]> {
  return [asFeed(url, await load(url)) ?? []].flat();
}

/** Keeps the address asked for, which is the one the site gives out, not where it redirects today. */
function asFeed(asked: Url, document: LoadedDocument): FoundFeed | undefined {
  const head = document.ok ? readFeed(document.body, document.url) : undefined;
  if (head === undefined) return undefined;
  return {
    format: head.format,
    title: titleOrHost(head.title ?? '', asked),
    feedUrl: asked,
    ...(head.siteUrl !== undefined && { siteUrl: head.siteUrl }),
  };
}

async function youtubeFeeds(sources: YouTubeSource[], load: LoadDocument): Promise<FoundFeed[]> {
  const feeds = await allFound(sources.map((source) => feedsOfSource(source, load)));
  if (feeds.length === 0) {
    throw new DiscoveryError(
      'YouTube has no feed for that address. Private playlists and deleted channels have none.',
    );
  }
  return feeds;
}

async function feedsOfSource(source: YouTubeSource, load: LoadDocument): Promise<FoundFeed[]> {
  if (source.kind === 'video') return feedsOfSource(await channelOfVideo(source.url, load), load);
  return feedsOf(source.url, await load(source.url), load);
}

/** What the lookups that worked found, once for each feed. */
async function allFound(lookups: Promise<FoundFeed[]>[]): Promise<FoundFeed[]> {
  const results = await Promise.allSettled(lookups);
  const feeds = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  return [...new Map(feeds.map((feed) => [feed.feedUrl, feed])).values()];
}
