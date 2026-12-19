/** Where a list is published, under its owner's public name, so slugs never collide across people. */
export function listPath(name: string, slug: string): string {
  return `/l/${encodeURIComponent(name)}/${encodeURIComponent(slug)}.opml`;
}
