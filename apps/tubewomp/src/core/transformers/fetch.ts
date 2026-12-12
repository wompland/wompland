import { z } from 'zod';
import { fetchPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

const configSchema = z
  .object({
    format: z
      .enum(['html', 'text'])
      .describe('What the page is read as. Use text for tables, such as .txt, .tsv and .csv files.')
      .default('html'),
  })
  .strict();

export const fetchTransformer: Transformer<z.output<typeof configSchema>> = {
  label: 'Fetch',
  description: 'Downloads the page at a URL as an HTML document or plain text.',
  configSchema,
  defaultConfig: { format: 'html' },
  ports: (config) => ({
    inputs: { in: { format: 'url', list: false } },
    outputs: { out: { format: config.format, list: false } },
  }),
  async run(inputs, config, context) {
    const page = await fetchPage(inputOf(inputs, 'in', { format: 'url', list: false }), context);
    if (config.format === 'text') {
      return { out: { format: 'text', list: false, data: { url: page.url, text: page.body } } };
    }
    return { out: { format: 'html', list: false, data: { url: page.url, html: page.body } } };
  },
};
