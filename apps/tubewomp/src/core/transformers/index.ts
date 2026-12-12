import { columnLinksTransformer } from './column-links.ts';
import { discoverFeedTransformer } from './discover-feed.ts';
import { fetchTransformer } from './fetch.ts';
import { linksTransformer } from './links.ts';
import { opmlTransformer } from './opml.ts';
import type { Transformer } from './transformer.ts';
import { xpathLinksTransformer } from './xpath-links.ts';

export type { DiscoveredFeeds, RunContext, Transformer, TransformerPorts } from './transformer.ts';

export const transformers = {
  fetch: fetchTransformer,
  links: linksTransformer,
  'xpath-links': xpathLinksTransformer,
  'column-links': columnLinksTransformer,
  'discover-feed': discoverFeedTransformer,
  opml: opmlTransformer,
};

export type TransformerId = keyof typeof transformers;

export const transformerIds = Object.keys(transformers) as [TransformerId, ...TransformerId[]];

/** Looks a transformer up without its config type, for code that handles any of them. */
export function transformerById(id: TransformerId): Transformer<unknown> {
  return transformers[id];
}
