import { z } from 'zod';
import { fetchPage } from './http.ts';
import { inputOf } from './transformer.ts';
import type { Transformer } from './transformer.ts';

export const fetchTransformer: Transformer<Record<string, never>> = {
  label: 'Fetch',
  description: 'Downloads the page at a URL as an HTML document.',
  configSchema: z.object({}).strict(),
  defaultConfig: {},
  ports: () => ({
    inputs: { in: { format: 'url', list: false } },
    outputs: { out: { format: 'html', list: false } },
  }),
  async run(inputs, _config, context) {
    const page = await fetchPage(inputOf(inputs, 'in', { format: 'url', list: false }), context);
    return { out: { format: 'html', list: false, data: { url: page.url, html: page.body } } };
  },
};
