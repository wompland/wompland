import type { Subscription, Url } from '@wompland/domain';

import { cleanTitle } from '../subscription.ts';
import { webUrl } from '../web-url.ts';
import { UnreachableError, type LoadDocument, type LoadedDocument } from './document.ts';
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

/**
 * Finds the feeds behind an address. An address that is a feed is the one answer.
 * Otherwise they are the feeds the page names in its `<link>` tags, or, when it names
 * none, those of the site's front page. Every feed given has been read, so a broken
 * link is never offered. Throws a `DiscoveryError` when there is none.
 */
export async function discoverFeeds(address: string, load: LoadDocument): Promise<FoundFeed[]> {
  const urls = urlsFor(address);
  const sources = youtubeSources(urls[0]);
  return sources.length > 0 ? youtubeFeeds(sources, load) : siteFeeds(urls, load);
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

async function siteFeeds(urls: [Url, ...Url[]], load: LoadDocument): Promise<FoundFeed[]> {
  const { asked, page } = await firstReachable(urls, load);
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
  for (const asked of urls) {
    try {
      return { asked, page: await load(asked) };
    } catch (error) {
      if (!(error instanceof UnreachableError)) throw error;
    }
  }
  throw new DiscoveryError(`Could not reach ${new URL(urls[0]).hostname}. Check the address.`);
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
    title: cleanTitle(head.title ?? '') || new URL(asked).hostname,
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
