import { decodeNumericReferences } from './html.ts';
import { httpUrl, isServableFeedUrl } from './links.ts';

/**
 * A stored URL as the parser reads it since it decodes numeric references, for rows
 * from before that. One whose decoded form the parser would drop stays as it is.
 */
export function decodedLink(url: string): string {
  const decoded = decodeNumericReferences(url);
  return decoded === url ? url : (httpUrl(decoded, undefined) ?? url);
}

/** {@link decodedLink} for an outline's `xmlUrl`, which is never normalized. */
export function decodedFeedUrl(url: string): string {
  const decoded = decodeNumericReferences(url);
  return isServableFeedUrl(decoded) ? decoded : url;
}
