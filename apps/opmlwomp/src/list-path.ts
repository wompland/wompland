/** Where a list is published, under its owner's public name, so slugs never collide across people. */
export function listPath(name: string, slug: string): string {
  return `/l/${encodeURIComponent(name)}/${encodeURIComponent(slug)}.opml`;
}

/** The name and slug in a path that `listPath` could give. */
export function parseListPath(path: string): { name: string; slug: string } | undefined {
  const [, name, slug] = /^\/l\/([^/]+)\/([^/]+)\.opml$/.exec(path) ?? [];
  return name === undefined || slug === undefined ? undefined : { name, slug };
}
