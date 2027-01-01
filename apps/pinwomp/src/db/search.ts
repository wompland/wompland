/** SQLite refuses a query with too many conditions. */
const MAX_WORDS = 50;

/** The words of a search that count, so that pins and tags agree on them. */
export const searchWords = (search: string): string[] =>
  search
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, MAX_WORDS);

/** Without case and accents, so that "cafe" finds "Café". Queries call it as `fold`. */
export const fold = (text: string): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** A LIKE pattern for folded text that contains `word`, with `\` as its escape. */
export const containing = (word: string): string =>
  `%${fold(word).replace(/[\\%_]/g, String.raw`\$&`)}%`;
