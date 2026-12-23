import type { Context } from 'hono';

import type { ListCopy, Store } from '../db/store.ts';

/** The folder a request asks for, or undefined when it asks for the whole river. */
export function askedFolder(c: Context): string | undefined {
  return c.req.query('folder')?.trim() || undefined;
}

/** A river's folders as its page offers them. */
export interface FolderChoice {
  /** In document order. None when the only folder holds every feed, which is no choice. */
  titles: string[];
  /** The folder shown. Undefined shows them all. */
  chosen: string | undefined;
}

/** Undefined when the list has no folder titled `chosen`. */
export function folderChoice(
  { lists }: Store,
  { key }: ListCopy,
  chosen: string | undefined,
): FolderChoice | undefined {
  const folders = lists.folders(key);
  const titles = folders.map((folder) => folder.title);
  if (chosen !== undefined && !titles.includes(chosen)) return undefined;
  const [only, ...others] = folders;
  const isWholeList = others.length === 0 && only?.feedCount === lists.feedUrls(key).length;
  return { titles: isWholeList ? [] : titles, chosen };
}
