import { z } from 'zod';
import type { Separator } from '../table.ts';
import { cellPasses, COMPARISONS, findColumn, parseTable, SEPARATORS } from '../table.ts';
import { resolveHttpUrls } from './dom.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const separators = Object.keys(SEPARATORS) as [Separator, ...Separator[]];

const filterSchema = z.object({
  column: z.string().min(1).describe('A header, or a column number.'),
  comparison: z.enum(COMPARISONS).default('is'),
  value: z.string().default(''),
});

const configSchema = z.object({
  separator: z.enum(separators).describe('What separates the columns.').default('tab'),
  header: z.boolean().describe('The first row names the columns.').default(true),
  column: z
    .string()
    .min(1)
    .describe('The column with the URLs: its header, or its number. 1 is the first, -1 the last.'),
  filters: z
    .array(filterSchema)
    .describe(
      'Keep only the rows that pass every filter. "at least" and "at most" work on numbers and on dates like 2026-12-12.',
    )
    .default([]),
});

export const columnLinksTransformer: Transformer<z.output<typeof configSchema>> = {
  label: 'Column links',
  description:
    'Lists the http(s) URLs in one column of a tab- or comma-separated table, without duplicates. Filters can pick the rows. Cells that are not full URLs are left out.',
  configSchema,
  defaultConfig: { separator: 'tab', header: true, column: '-1', filters: [] },
  ports: () => ({
    inputs: { in: { format: 'text', list: false } },
    outputs: { out: { format: 'url', list: true } },
  }),
  run(inputs, config) {
    const { text } = inputOf(inputs, 'in', { format: 'text', list: false });
    const table = parseTable(text, config.separator);
    const header = config.header ? table[0] : undefined;
    const rows = config.header ? table.slice(1) : table;
    const width = table[0]?.length ?? 0;
    if (width === 0) throw new Error('The table is empty');
    const column = findColumn(config.column, header, width);
    const filters = config.filters.map((filter) => ({
      ...filter,
      index: findColumn(filter.column, header, width),
    }));
    const cells = rows
      .filter((row) =>
        filters.every(({ index, comparison, value }) =>
          cellPasses(row[index] ?? '', comparison, value),
        ),
      )
      .map((row) => row[column] ?? '');
    return Promise.resolve({
      out: { format: 'url', list: true, data: resolveHttpUrls(cells) },
    });
  },
};
