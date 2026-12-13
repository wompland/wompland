import type { FeedPush, Subscription } from '../types.ts';

/** The push registration a list or feed asks for, read from its latest full fetch. */
export type Wanted = Pick<Subscription, 'protocol' | 'endpoint' | 'topic'>;

/** A list names its cloud server as a full pleaseNotify URL in `source:cloud`. */
export function desiredForList(opmlUrl: string, head: Record<string, string>): Wanted | null {
  const endpoint = head['source:cloud']?.trim();
  return endpoint ? { protocol: 'rsscloud', endpoint, topic: opmlUrl } : null;
}

/** WebSub wins over rssCloud: its pushes are signed and its leases last longer. */
export function desiredForFeed(feedUrl: string, feed: FeedPush): Wanted | null {
  if (feed.hub && feed.self) return { protocol: 'websub', endpoint: feed.hub, topic: feed.self };
  if (feed.cloud?.protocol !== 'http-post') return null;
  return { protocol: 'rsscloud', endpoint: feed.cloud.url, topic: feedUrl };
}
