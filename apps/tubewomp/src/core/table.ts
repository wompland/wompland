export const SEPARATORS = { tab: '\t', comma: ',' } as const;
export type Separator = keyof typeof SEPARATORS;

/**
 * Splits delimited text into rows of cells, leaving out blank lines. In
 * comma-separated text, a cell in double quotes may hold commas, line breaks
 * and doubled quotes (RFC 4180). Tab-separated text has no quoting.
 */
export function parseTable(text: string, separator: Separator): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const rows =
    separator === 'comma'
      ? parseCsv(body)
      : body.split(/\r\n|\n|\r/).map((line) => line.split(SEPARATORS[separator]));
  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

/** One cell, quoted or plain, and what ends it: a comma, a line break or the end of the text. */
const CSV_CELL = /(?:"([^"]*(?:""[^"]*)*)"|([^",\r\n][^,\r\n]*)?)(,|\r\n|\n|\r|$)/y;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  CSV_CELL.lastIndex = 0;
  for (;;) {
    const start = CSV_CELL.lastIndex;
    const match = CSV_CELL.exec(text);
    if (match === null) {
      const line = text.slice(0, start).split(/\r\n|\n|\r/).length;
      throw new Error(`Line ${line} has a quoted cell that is not closed properly`);
    }
    const [, quoted, plain = '', end] = match;
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end === ',') continue;
    rows.push(row);
    row = [];
    if (end === '') return rows;
  }
}

/**
 * Finds a column by its header, ignoring case, or by its number: 1 is the
 * first and -1 the last. Returns its index. `width` is the number of columns.
 */
export function findColumn(column: string, header: string[] | undefined, width: number): number {
  const wanted = column.trim();
  const named = header?.findIndex((name) => sameText(name, wanted)) ?? -1;
  if (named !== -1) return named;
  const number = Number(wanted);
  const index = number > 0 ? number - 1 : width + number;
  if (wanted !== '' && Number.isInteger(number) && number !== 0 && index >= 0 && index < width) {
    return index;
  }
  throw new Error(
    header === undefined
      ? `No column ${wanted}: use a number from 1 to ${width}, or -1 for the last column`
      : `No column "${wanted}". The columns are ${header.join(', ')}`,
  );
}

export const COMPARISONS = ['is', 'is not', 'contains', 'at least', 'at most'] as const;
export type Comparison = (typeof COMPARISONS)[number];

/**
 * Whether a cell passes a filter. Text is compared without regard to case.
 * "at least" and "at most" compare numbers as numbers and anything else as
 * text, which puts dates like 2026-12-12 in order. An empty cell is neither.
 */
export function cellPasses(cell: string, comparison: Comparison, value: string): boolean {
  switch (comparison) {
    case 'is':
      return sameText(cell, value);
    case 'is not':
      return !sameText(cell, value);
    case 'contains':
      return cell.toLowerCase().includes(value.trim().toLowerCase());
    case 'at least':
      return cell.trim() !== '' && compare(cell.trim(), value.trim()) >= 0;
    case 'at most':
      return cell.trim() !== '' && compare(cell.trim(), value.trim()) <= 0;
  }
}

function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function compare(a: string, b: string): number {
  const difference = Number(a) - Number(b);
  if (!Number.isNaN(difference) && b !== '') return difference;
  return a < b ? -1 : a > b ? 1 : 0;
}
