/** Where a publish block's output is served: under its owner's public name, so slugs never collide across people. */
export function publishedPath(publicName: string, slug: string): string {
  return `/p/${encodeURIComponent(publicName)}/${encodeURIComponent(slug)}`;
}
