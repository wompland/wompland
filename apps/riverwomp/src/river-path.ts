/** Where a person's rivers are listed. `name` is their public name. */
export function personPath(name: string): string {
  return `/r/${encodeURIComponent(name)}/`;
}

/** Where a river is, under its owner's public name, so slugs never collide across people. */
export function riverPath(name: string, slug: string): string {
  return `${personPath(name)}${encodeURIComponent(slug)}/`;
}

/** The river at `path`, showing one of its folders. */
export function folderPath(path: string, folder: string): string {
  return `${path}?folder=${encodeURIComponent(folder)}`;
}
