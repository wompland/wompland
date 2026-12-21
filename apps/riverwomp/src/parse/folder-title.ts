import { plainText, shortened } from './html.ts';
import { MAX_FOLDER_TITLE_LENGTH } from './limits.ts';

/**
 * A folder's title: plain text on one line. Undefined when `raw` has no text. It goes
 * into a URL, which cannot hold half of a surrogate pair.
 */
export function folderTitle(raw: string | undefined): string | undefined {
  const text = plainText(raw);
  return text && shortened(text, MAX_FOLDER_TITLE_LENGTH).toWellFormed();
}
