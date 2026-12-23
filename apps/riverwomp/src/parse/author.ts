import { plainText, shortened } from './html.ts';
import { MAX_AUTHOR_LENGTH } from './limits.ts';

/** Far more than anyone reads, and than fit in MAX_AUTHOR_LENGTH. */
const MAX_AUTHORS = 20;
/** Characters read of one author: room for a long email address beside the name. */
const MAX_RAW_LENGTH = 1_000;

/**
 * The authors of an item as a person reads them, in one line of plain text. An email address
 * is left out, unless it is all the feed says about an author.
 */
export function authorLine(raw: string[] = []): string | undefined {
  const names = raw
    .slice(0, MAX_AUTHORS)
    .map((author) => plainText(author.slice(0, MAX_RAW_LENGTH)))
    .filter((author) => author !== undefined)
    .map(withoutEmail);
  if (names.length === 0) return undefined;
  return shortened([...new Set(names)].join(', '), MAX_AUTHOR_LENGTH).toWellFormed();
}

/** `ada@example.com (Ada Lovelace)`, as RSS has it, and other ways to write the two together. */
function withoutEmail(author: string): string {
  if (!author.includes('@')) return author;
  const words = author.replaceAll('(', ' (').split(/\s+/);
  const name = words.filter((word) => !isEmail(word)).join(' ');
  return unwrapped(name.trim()) || author;
}

/** `@ada@social.example` is no email address, and people read it as a name. */
const isEmail = (word: string): boolean => /^[^@]+@[^@]+\.[^@]+$/.test(word);

const unwrapped = (name: string): string => /^\(([^()]*)\)$/.exec(name)?.[1]?.trim() ?? name;
