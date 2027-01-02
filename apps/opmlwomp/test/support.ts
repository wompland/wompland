import type { Url } from '@wompland/domain';

import type { Discovery, FoundFeed } from '../src/discover/discover.ts';

export const feed = (name: string): FoundFeed => ({
  format: 'RSS',
  title: `${name} & co`,
  feedUrl: `https://${name}.example/rss` as Url,
  siteUrl: `https://${name}.example/` as Url,
});

export const listAt = (url: string, title = 'V & co'): Discovery => ({
  kind: 'list',
  include: { title, url: url as Url },
});
