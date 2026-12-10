import type { Url } from '@wompland/domain';
import type { Block, Edge, PipeDraft } from './pipe.ts';

const at = { x: 0, y: 0 };

export function source(id: string, url: string): Block {
  return {
    id,
    type: 'source',
    value: { format: 'url', list: false, data: url as Url },
    position: at,
  };
}

export function transform(
  id: string,
  transformer: 'fetch' | 'links' | 'opml' | 'xpath-links',
  config: unknown = {},
): Block {
  return {
    id,
    type: 'transform',
    step: { transformer, config },
    stopWhenUnchanged: false,
    position: at,
  };
}

export function map(
  id: string,
  transformer: 'discover-feed' | 'fetch' | 'links',
  config: unknown = {},
): Block {
  return { id, type: 'map', step: { transformer, config }, stopWhenUnchanged: false, position: at };
}

export function publish(id: string, slug: string): Block {
  return { id, type: 'publish', slug, position: at };
}

export function edge(from: string, to: string, ports: { from?: string; to?: string } = {}): Edge {
  return {
    id: `${from}->${to}`,
    from: { block: from, port: ports.from ?? 'out' },
    to: { block: to, port: ports.to ?? 'in' },
  };
}

/** Each block feeds the next. */
export function chain(...blocks: Block[]): PipeDraft {
  const edges = blocks.slice(1).map((block, index) => edge(blocks[index]!.id, block.id));
  return { name: 'test', blocks, edges, triggers: [] };
}

export function blogrollPipe(): PipeDraft {
  return chain(
    source('src', 'https://blogroll.example/'),
    transform('fetch', 'fetch'),
    transform('links', 'xpath-links', { expression: "//ul[contains(@class,'blogroll')]//a/@href" }),
    map('feeds', 'discover-feed'),
    transform('opml', 'opml', { title: 'Blogroll' }),
    publish('pub', 'blogroll.opml'),
  );
}
