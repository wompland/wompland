/** The origin of a website, such as `https://example.com`. */
export type Site = string;

/**
 * The site whose icon stands for a feed: the one the feed says it belongs to, or else
 * the one it comes from. Undefined when neither address is on the web.
 */
export function siteOf(feed: { htmlUrl: string; feedUrl: string }): Site | undefined {
  return [feed.htmlUrl, feed.feedUrl]
    .map((url) => URL.parse(url))
    .find((url) => url?.protocol === 'https:' || url?.protocol === 'http:')?.origin;
}
